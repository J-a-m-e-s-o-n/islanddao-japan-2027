/**
 * The real production build: the function Vercel would run, against real
 * Redis. Needs `astro build` first, which `pnpm check` does.
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { after, before, describe, it } from 'node:test';
import { pathToFileURL } from 'node:url';
import { haveRedis, startRedis } from './redis.ts';

const DIR = '.vercel/output/functions/_render.func';
const CODE = 'a-long-group-passcode';

/** Runs the built function in its own process, with exactly this environment. */
async function deploy(env: Record<string, string>) {
  const { default: conf } = await import(pathToFileURL(`${DIR}/.vc-config.json`).href, { with: { type: 'json' } });
  const child = spawn(process.execPath, ['--input-type=module', '-e', `
    import { createServer } from 'node:http';
    const { default: handler } = await import(${JSON.stringify(pathToFileURL(`${process.cwd()}/${DIR}/${conf.handler}`).href)});
    const s = createServer((q, r) => handler(q, r)).listen(0, '127.0.0.1', () => console.log('PORT ' + s.address().port));
  `], { env: { PATH: process.env.PATH!, NODE_ENV: 'production', ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  const port = await new Promise<number>((done, fail) => {
    let err = '';
    child.stderr.on('data', (d) => (err += d));
    child.stdout.on('data', (d) => { const m = /PORT (\d+)/.exec(String(d)); if (m) done(+m[1]); });
    child.on('exit', () => fail(new Error(err)));
  });
  const call = (method: string, path: string, headers: Record<string, string> = {}, body?: unknown) =>
    fetch(`http://127.0.0.1:${port}${path}`, {
      method,
      headers: { 'x-forwarded-for': '1.1.1.1', ...(method === 'GET' ? {} : { 'content-type': 'application/json' }), ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  return { call, base: `http://127.0.0.1:${port}`, stop: () => child.kill() };
}

const skip = !haveRedis ? 'redis-server is not installed' : !existsSync(DIR) ? 'run astro build first' : false;

describe('deployed build', { skip }, () => {
  let redis: Awaited<ReturnType<typeof startRedis>>;
  let app: Awaited<ReturnType<typeof deploy>>;
  let sam = '';
  let bearer: Record<string, string> = {};
  before(async () => {
    redis = await startRedis();
    app = await deploy({ TRIP_PASSCODE: CODE, KV_REST_API_URL: redis.url, KV_REST_API_TOKEN: redis.token, VERCEL_ENV: 'production' });
  });
  after(() => (app?.stop(), redis?.stop()));

  it('tells nothing to anyone who has not signed in', async () => {
    for (const [method, path] of [['GET', '/api/trip'], ['PUT', '/api/items/idea/x'], ['DELETE', '/api/items/idea/x'], ['POST', '/api/photo'], ['GET', '/api/photo/x'], ['PUT', '/api/account'], ['POST', '/api/account/reset']]) {
      const r = await app.call(method, path, { 'x-trip': '1' }, method === 'GET' ? undefined : {});
      assert.equal(r.status, 401, `${method} ${path}`);
      assert.deepEqual(Object.keys(await r.json()), ['error']);
    }
    assert.equal((await app.call('GET', '/api/trip', { cookie: 'trip=nope' })).status, 401);
    // The group code alone no longer opens anything.
    assert.equal((await app.call('GET', '/api/trip', { authorization: `Bearer ${CODE}` })).status, 401);
    assert.equal((await app.call('GET', '/api/calendar/nope.ics')).status, 404);
  });

  it('makes an account with the group code, then reads and writes with a cookie', async () => {
    const make = (body: object, headers: Record<string, string> = { 'x-trip': '1' }) => app.call('POST', '/api/account', headers, body);
    assert.equal((await make({ name: 'Sam', password: 'noodles' })).status, 403);
    assert.equal((await make({ name: 'Sam', password: 'noodles', code: 'wrong' })).status, 403);
    assert.equal((await make({ name: 'Sam', password: 'noodles', code: CODE }, {})).status, 403);
    const r = await make({ name: 'Sam', password: 'noodles', code: CODE });
    assert.equal(r.status, 200, await r.clone().text());
    const set = r.headers.get('set-cookie')!;
    assert.match(set, /HttpOnly/i);
    assert.match(set, /Secure/i);
    assert.match(set, /SameSite=Lax/i);
    ({ me: sam } = await r.json());
    const cookie = { cookie: set.split(';')[0] };
    // Another site can send the cookie but not the header.
    assert.equal((await app.call('PUT', `/api/items/person/${sam}`, cookie, { needs: 'No nuts' })).status, 403);
    const ok = await app.call('PUT', `/api/items/person/${sam}`, { ...cookie, 'x-trip': '1', 'x-trip-person': 'kai' }, { needs: 'No nuts' });
    assert.equal(ok.status, 200, await ok.clone().text());
    // It goes by who's signed in, whatever the request claims.
    assert.equal((await ok.json()).item.updatedBy, sam);
    const got = await (await app.call('GET', '/api/trip', cookie)).json();
    assert.deepEqual([got.me, got.items.length, got.accounts], [sam, 1, [sam]]);
    assert.deepEqual(await (await app.call('GET', `/api/trip?rev=${got.rev}`, cookie)).json(), { rev: got.rev });
    bearer = { authorization: `Bearer ${got.key}` };
    const again = await app.call('POST', '/api/session', { 'x-trip': '1' }, { name: 'sam', password: 'noodles' });
    assert.equal((await again.json()).me, sam);
  });

  it('lets an agent in with a key and serves the calendar feed', async () => {
    const put = await app.call('PUT', '/api/items/idea/den', bearer, { title: 'Den', category: 'food', date: '2027-03-08', time: '19:00' });
    assert.equal(put.status, 200, await put.clone().text());
    const vote = await app.call('PUT', `/api/items/vote/den.${sam}`, bearer, { idea: 'den', person: sam, value: 'want' });
    assert.equal(vote.status, 200, await vote.clone().text());
    const { feed } = await (await app.call('GET', '/api/trip', bearer)).json();
    const ics = await app.call('GET', `${feed}?for=${sam}`);
    assert.match(ics.headers.get('content-type')!, /text\/calendar/);
    assert.match(await ics.text(), /SUMMARY:Den/);
    // Passwords are for people.
    assert.equal((await app.call('PUT', '/api/account', bearer, { current: 'noodles', password: 'dumplings' })).status, 403);
    assert.equal((await app.call('POST', '/api/account/reset', bearer, { person: sam })).status, 403);
  });

  it('takes a picture and gives it back only to people on the trip', async () => {
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 1, 2, 254]);
    const send = (body: Uint8Array<ArrayBuffer>) => fetch(`${app.base}/api/photo`, { method: 'POST', headers: { ...bearer, 'content-type': 'image/jpeg' }, body });
    const r = await send(jpeg);
    assert.equal(r.status, 200, await r.clone().text());
    const { src } = await r.json();
    assert.equal((await app.call('GET', src)).status, 401);
    const back = await app.call('GET', src, bearer);
    assert.equal(back.headers.get('content-type'), 'image/jpeg');
    assert.match(back.headers.get('cache-control')!, /private/);
    assert.deepEqual(new Uint8Array(await back.arrayBuffer()), jpeg);
    assert.equal((await app.call('PUT', '/api/items/photo/den.a', bearer, { idea: 'den', src })).status, 200);
    assert.equal((await send(new TextEncoder().encode('<script>'))).status, 400);
  });

  it('tells an agent when the day it picked is a bad one', async () => {
    const put = async (date: string) =>
      (await app.call('PUT', '/api/items/idea/noodles', bearer, { title: 'Noodles', category: 'food', closed: [1], date })).json();
    assert.match((await put('2027-03-08')).warnings[0], /shut on Mon 8 Mar/);
    assert.equal('warnings' in (await put('2027-03-09')), false);
  });

  it('rejects bad input readably', async () => {
    const r = await app.call('PUT', '/api/items/idea/den', bearer, { link: 'javascript:alert(1)' });
    assert.equal(r.status, 400);
    assert.match((await r.json()).error, /http/);
    assert.equal((await app.call('PUT', '/api/items/idea/den', bearer, [])).status, 400);
    assert.equal((await app.call('PUT', '/api/items/idea/den', bearer, { notes: 'x'.repeat(40_000) })).status, 413);
  });

  it('stops someone guessing, without locking out everyone else', async () => {
    const guess = (password: string, ip: string) => app.call('POST', '/api/session', { 'x-forwarded-for': ip, 'x-trip': '1' }, { name: 'Sam', password });
    const burst = await Promise.all(Array.from({ length: 60 }, () => guess('wrong', '6.6.6.6')));
    assert.equal(burst.filter((r) => r.status === 401).length, 20);
    assert.equal((await guess('noodles', '6.6.6.6')).status, 429);
    // Signing in correctly never uses up tries.
    for (let i = 0; i < 25; i++) assert.equal((await guess('noodles', '7.7.7.7')).status, 200);
  });

  it('keeps preview deployments away from the real trip', async () => {
    const preview = await deploy({ TRIP_PASSCODE: CODE, KV_REST_API_URL: redis.url, KV_REST_API_TOKEN: redis.token, VERCEL_ENV: 'preview' });
    try {
      // Same database, but its own people: this key means nothing there.
      assert.equal((await preview.call('GET', '/api/trip', bearer)).status, 401);
    } finally {
      preview.stop();
    }
  });

  it('lets anyone with the address make an account when there is no group code', async () => {
    const open = await deploy({ KV_REST_API_URL: redis.url, KV_REST_API_TOKEN: redis.token, VERCEL_ENV: 'development' });
    try {
      assert.equal((await open.call('GET', '/api/trip')).status, 401);
      const r = await open.call('POST', '/api/account', { 'x-trip': '1' }, { name: 'Kai', password: 'dumplings' });
      assert.equal(r.status, 200, await r.clone().text());
      const got = await (await open.call('GET', '/api/trip', { cookie: r.headers.get('set-cookie')!.split(';')[0] })).json();
      assert.equal(got.invite, false);
      assert.deepEqual(got.items.map((i: { name: string }) => i.name), ['Kai']);
      // A page on another site can't get permission to write.
      const ask = await open.call('OPTIONS', '/api/items/person/kai', { origin: 'https://elsewhere.example', 'access-control-request-method': 'PUT' });
      assert.equal(ask.headers.get('access-control-allow-origin'), null);
    } finally {
      open.stop();
    }
  });

  it('stays shut when it is not set up properly', async () => {
    const cases: [Record<string, string>, RegExp][] = [
      [{ TRIP_PASSCODE: 'short', KV_REST_API_URL: redis.url, KV_REST_API_TOKEN: redis.token }, /too short/],
      [{ TRIP_PASSCODE: CODE }, /No database/],
      [{ TRIP_PASSCODE: '東京でラーメンを食べよう', KV_REST_API_URL: redis.url, KV_REST_API_TOKEN: redis.token }, /plain English/],
      [{ TRIP_PASSCODE: CODE, KV_REST_API_URL: redis.url, KV_REST_API_TOKEN: redis.token }, /VERCEL_ENV is missing/],
    ];
    await Promise.all(cases.map(async ([env, message]) => {
      const a = await deploy(env);
      try {
        for (const code of ['', 'short', CODE]) {
          const r = await a.call('POST', '/api/account', { 'x-trip': '1' }, { name: 'Sam', password: 'noodles', code });
          assert.equal(r.status, 503);
          assert.match((await r.json()).error, message);
        }
        assert.equal((await a.call('GET', '/api/trip', { authorization: 'Bearer short' })).status, 503);
      } finally {
        a.stop();
      }
    }));
  });
});
