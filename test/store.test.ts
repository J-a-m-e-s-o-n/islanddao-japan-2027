import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import { erase, readAll, Refused, remove, save } from '../src/server/items.ts';
import { agentKey, changePassword, createAccount, resetPassword, signIn, whoIs } from '../src/server/accounts.ts';
import { addPhoto, MAX_PHOTO, readPhoto, stripped } from '../src/server/photos.ts';
import { fileStore, redisStore, type Store } from '../src/server/store.ts';
import { haveRedis, startRedis } from './redis.ts';

it('takes the hidden camera data out of a picture, but keeps it the right way up', () => {
  const part = (marker: number, body: Buffer) => Buffer.concat([Buffer.from([0xff, marker, (body.length + 2) >> 8, (body.length + 2) & 255]), body]);
  // Little-endian EXIF: turned (6), and a second entry pointing at the place.
  const exif = Buffer.concat([Buffer.from('Exif\0\0II*\0\x08\0\0\0\x02\0', 'latin1'), Buffer.from([0x12, 1, 3, 0, 1, 0, 0, 0, 6, 0, 0, 0, 0x25, 0x88, 4, 0, 1, 0, 0, 0, 38, 0, 0, 0, 0, 0, 0, 0]), Buffer.from('SECRET PLACE')]);
  const start = Buffer.from([0xff, 0xd8]);
  const table = part(0xdb, Buffer.from('table'));
  const picture = Buffer.concat([Buffer.from([0xff, 0xda, 0, 3, 1]), Buffer.from('pixels \xff\xe1', 'latin1'), Buffer.from([0xff, 0xd9])]);
  const out = Buffer.from(stripped(Buffer.concat([start, part(0xe1, exif), part(0xe1, Buffer.from('http://ns.adobe.com/xap SECRET')), part(0xfe, Buffer.from('SECRET')), table, picture])));
  assert.ok(!out.includes('SECRET'));
  assert.ok(out.includes(table) && out.subarray(-picture.length).equals(picture));
  // Once more changes nothing, so what was written back is readable.
  assert.deepEqual(Buffer.from(stripped(out)), out);
  assert.equal(out[2 + 29], 6);
  const plain = Buffer.concat([start, table, picture]);
  assert.deepEqual(Buffer.from(stripped(plain)), plain);
});

const redis = haveRedis ? await startRedis() : null;
after(() => redis?.stop());

let n = 0;
const stores: [string, (() => Promise<Store>) | null][] = [
  ['file', async () => fileStore(join(await mkdtemp(join(tmpdir(), 'trip-')), 'trip.json'))],
  ['redis', redis && (async () => redisStore(redis.url, redis.token, `t${n++}`))],
];
const refuses = (status: number, match: RegExp) => (e: unknown) =>
  e instanceof Refused && e.status === status && match.test(e.message);

for (const [name, make] of stores) {
  describe(`${name} store`, { skip: !make && 'redis-server is not installed' }, () => {
    const seeded = async () => {
      const s = await make!();
      await save(s, 'person', 'sam', { name: 'Sam', line: 0 }, 'sam');
      await save(s, 'person', 'kai', { name: 'Kai', line: 1 }, 'kai');
      await save(s, 'idea', 'ramen', { title: 'Ramen', category: 'food' }, 'sam');
      return s;
    };

    it('keeps both when two people edit different fields at once', async () => {
      const s = await seeded();
      await Promise.all([
        save(s, 'idea', 'ramen', { area: 'Shinjuku' }, 'sam'),
        save(s, 'idea', 'ramen', { notes: 'Cash only' }, 'kai'),
        save(s, 'idea', 'ramen', { date: '2027-03-08' }, 'kai'),
      ]);
      const i = (await readAll(s)).find((x) => x.id === 'ramen') as any;
      assert.deepEqual([i.area, i.notes, i.date], ['Shinjuku', 'Cash only', '2027-03-08']);
      assert.equal(await s.rev(), 6);
    });

    it('takes a burst of separate writes without losing any', async () => {
      const s = await seeded();
      await Promise.all(Array.from({ length: 25 }, (_, i) =>
        save(s, 'comment', `c${i}`, { idea: 'ramen', person: 'sam', text: `n${i} 🍜` }, 'sam')));
      const c = (await readAll(s)).filter((x) => x.kind === 'comment') as any[];
      assert.equal(c.length, 25);
      assert.ok(c.every((x) => x.text.endsWith('🍜')));
    });

    it('refuses the same thing twice, and says which one is there', async () => {
      const s = await seeded();
      await assert.rejects(save(s, 'person', 'kai-2', { name: ' KAI ', line: 2 }, 'sam'), refuses(409, /id kai\)/));
      await assert.rejects(save(s, 'person', 'sam', { name: 'Kai' }, 'sam'), refuses(409, /initial/));
      await save(s, 'person', 'kai-b', { name: 'Kai B', line: 2 }, 'sam');
      const flat = { name: 'Flat', from: '2027-03-01', to: '2027-03-05' };
      await save(s, 'stay', 'flat', flat, 'sam');
      await assert.rejects(save(s, 'stay', 'flat-2', flat, 'kai'), refuses(409, /id flat\)/));
      await save(s, 'stay', 'flat-3', { ...flat, from: '2027-03-05', to: '2027-03-09' }, 'kai');
      const flight = { person: 'sam', direction: 'arrive', date: '2027-03-01', text: 'Flight' };
      await save(s, 'travel', 't1', flight, 'sam');
      await assert.rejects(save(s, 'travel', 't2', { ...flight, text: 'Other words' }, 'sam'), refuses(409, /id t1/));
      await assert.rejects(save(s, 'idea', 'ramen-2', { title: 'ramen', category: 'food' }, 'kai'), refuses(409, /id ramen\)/));
      // Repeating a save with the same id is a retry, not a duplicate.
      await save(s, 'stay', 'flat', flat, 'sam');
      // Once it's deleted, the name is free.
      await remove(s, 'stay', 'flat', 'sam');
      await save(s, 'stay', 'flat-4', flat, 'kai');
    });

    it('keeps places to stay off the calendar', async () => {
      const s = await seeded();
      const flat = { title: 'Flat', category: 'stay', from: '2027-03-06', to: '2027-03-12', yen: 180_000, sleeps: 4 };
      await save(s, 'idea', 'flat', flat, 'sam');
      await assert.rejects(save(s, 'idea', 'flat', { date: '2027-03-06' }, 'sam'), refuses(400, /not a day on the calendar/));
      await assert.rejects(save(s, 'idea', 'flat', { to: '2027-03-06' }, 'sam'), refuses(400, /after check-in/));
      await save(s, 'person', 'sam', { sharing: true }, 'sam');
      await save(s, 'person', 'sam', { sharing: null }, 'sam');
      const sam = (await readAll(s)).find((x) => x.id === 'sam') as any;
      assert.deepEqual([sam.name, 'sharing' in sam], ['Sam', false]);
      // Booked under the same id: the idea stays, with its votes and pictures.
      await save(s, 'stay', 'flat', { name: 'Flat', from: '2027-03-06', to: '2027-03-12', people: ['sam'] }, 'sam');
    });

    it('makes accounts, and lets only the right password in', async () => {
      const s = await make!();
      const sam = await createAccount(s, ' Sam ', 'noodles');
      assert.equal(await whoIs(s, 'session', sam.session), sam.person);
      const person = (await readAll(s))[0] as any;
      assert.deepEqual([person.kind, person.id, person.name, person.line], ['person', sam.person, 'Sam', 0]);
      assert.equal((await signIn(s, 'sAM', 'noodles ')).person, sam.person);
      await assert.rejects(signIn(s, 'Sam', 'noodle'), refuses(401, /password/));
      await assert.rejects(signIn(s, 'Kai', 'noodles'), refuses(404, /Create one/));
      await assert.rejects(createAccount(s, 'SAM', 'other-one'), refuses(409, /already has an account/));
      await assert.rejects(createAccount(s, 'Kai', '12345'), refuses(400, /6 characters/));
      await assert.rejects(createAccount(s, '  ', 'noodles'), refuses(400, /name/));
      // Never in what everyone gets to see.
      assert.doesNotMatch(JSON.stringify([await readAll(s), await s.log(50)]), /hash|salt|stamp|noodles/);
    });

    it('hands over a person a friend added, once', async () => {
      const s = await seeded();
      assert.deepEqual(await s.accountIds(), []);
      const tries = await Promise.allSettled([createAccount(s, 'kai', 'first-one'), createAccount(s, 'Kai', 'second-one')]);
      const won = tries.filter((t) => t.status === 'fulfilled');
      assert.equal(won.length, 1);
      assert.equal(won[0].value.person, 'kai');
      assert.deepEqual(await s.accountIds(), ['kai']);
      assert.equal((await readAll(s)).filter((i) => i.kind === 'person').length, 2);
    });

    it('ends sign-ins and keys when they should end', async () => {
      const s = await make!();
      const { person, session } = await createAccount(s, 'Sam', 'noodles');
      const kai = await createAccount(s, 'Kai', 'dumplings');
      const key = await agentKey(s, person);
      assert.equal(await whoIs(s, 'agent', key), person);
      // One can't stand in for the other, or for somebody else.
      assert.equal(await whoIs(s, 'session', key), null);
      assert.equal(await whoIs(s, 'agent', session), null);
      assert.equal(await whoIs(s, 'session', session.replace(person, kai.person)), null);
      for (const bad of ['', person, `${person}.`, `${person}.x`, `${session}.x`, '__proto__.x']) assert.equal(await whoIs(s, 'session', bad), null);

      await assert.rejects(changePassword(s, person, 'wrong', 'new-noodles'), refuses(403, /current/));
      const next = await changePassword(s, person, 'noodles', 'new-noodles');
      assert.equal(await whoIs(s, 'session', session), null);
      assert.equal(await whoIs(s, 'agent', key), null);
      assert.equal(await whoIs(s, 'session', next.session), person);

      const temporary = await resetPassword(s, person, kai.person);
      assert.equal(await whoIs(s, 'session', next.session), null);
      const again = await signIn(s, 'Sam', temporary);
      const [entry] = await s.log(1);
      assert.deepEqual([entry.by, entry.id, entry.detail], [kai.person, person, 'password reset']);
      assert.ok(!JSON.stringify(entry).includes(temporary));

      // Off the trip is out, back on is in.
      await remove(s, 'person', person, kai.person);
      assert.equal(await whoIs(s, 'session', again.session), null);
      await save(s, 'person', person, {}, kai.person, true);
      assert.equal(await whoIs(s, 'session', again.session), person);
    });

    it('keeps pictures with their idea, and erases them with it', async () => {
      const s = await seeded();
      const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
      const id = await addPhoto(s, jpeg);
      assert.deepEqual([...(await readPhoto(s, id))!.bytes], [...jpeg]);
      assert.equal((await readPhoto(s, id))!.type, 'image/jpeg');
      assert.equal(await readPhoto(s, '../trip.json'), null);
      await assert.rejects(addPhoto(s, new TextEncoder().encode('<svg onload=alert(1)>')), refuses(400, /JPEG/));
      await assert.rejects(addPhoto(s, new Uint8Array(MAX_PHOTO + 1)), refuses(413, /too big/));
      await Promise.all([
        save(s, 'photo', 'ramen.a', { idea: 'ramen', src: `/api/photo/${id}` }, 'sam'),
        save(s, 'photo', 'ramen.b', { idea: 'ramen', src: 'https://example.com/b.jpg' }, 'kai'),
      ]);
      assert.equal((await readAll(s)).filter((x) => x.kind === 'photo').length, 2);
      for (const src of ['http://example.com/a.jpg', 'javascript:alert(1)', '/api/trip', '/api/photo/../trip'])
        await assert.rejects(save(s, 'photo', 'ramen.c', { idea: 'ramen', src }, 'sam'), refuses(400, /https/));
      await assert.rejects(save(s, 'photo', 'other.c', { idea: 'ramen', src: 'https://example.com/a.jpg' }, 'sam'), refuses(400, /different id/));
      await remove(s, 'idea', 'ramen', 'sam');
      assert.ok(await readPhoto(s, id));
      await erase(s, 'idea', 'ramen');
      assert.equal(await readPhoto(s, id), null);
      assert.equal((await readAll(s)).filter((x) => x.kind === 'photo').length, 0);
    });

    it('clears a field with null and refuses bad input', async () => {
      const s = await seeded();
      await save(s, 'idea', 'ramen', { area: 'X' }, 'sam');
      assert.equal('area' in (await save(s, 'idea', 'ramen', { area: null }, 'sam')), false);
      await assert.rejects(save(s, 'idea', 'ramen', { title: null }, 'sam'), refuses(400, /title/));
      await assert.rejects(save(s, 'idea', 'ramen', { link: 'javascript:alert(1)' }, 'sam'), refuses(400, /http/));
      await assert.rejects(save(s, 'idea', 'ramen', { date: '2027-02-30' }, 'sam'), refuses(400, /real date/));
      await assert.rejects(save(s, 'idea', 'ramen', { adress: 'x' }, 'sam'), refuses(400, /no field "adress"/));
      await assert.rejects(save(s, 'nope', 'x', {}, 'sam'), refuses(404, /Kinds/));
      await assert.rejects(save(s, 'constructor', 'x', {}, 'sam'), refuses(404, /Kinds/));
      await assert.rejects(save(s, 'idea', '../x', { title: 'x', category: 'food' }, 'sam'), refuses(400, /valid idea id/));
    });

    it('allows one vote per person, and only on things that exist', async () => {
      const s = await seeded();
      const vote = (id: string, d: object) => save(s, 'vote', id, d as any, 'sam');
      await vote('ramen.sam', { idea: 'ramen', person: 'sam', value: 'want' });
      await vote('ramen.sam', { value: 'pass' });
      assert.equal((await readAll(s)).filter((x) => x.kind === 'vote').length, 1);
      await assert.rejects(vote('ramen.kai', { idea: 'ramen', person: 'sam', value: 'want' }), refuses(400, /different id/));
      await assert.rejects(vote('sushi.sam', { idea: 'sushi', person: 'sam', value: 'want' }), refuses(400, /doesn't exist/));
      await assert.rejects(save(s, 'days', 'bob', { days: {} }, 'sam'), refuses(400, /person bob/));
      await assert.rejects(save(s, 'expense', 'e', { title: 'x', yen: 100, paidBy: 'sam', split: ['bob'] }, 'sam'), refuses(400, /bob/));
    });

    it('deletes, restores and erases', async () => {
      const s = await seeded();
      await save(s, 'comment', 'c', { idea: 'ramen', person: 'sam', text: 'door code 1234' }, 'sam');
      await assert.rejects(erase(s, 'idea', 'ramen'), refuses(400, /Delete it first/));
      await remove(s, 'idea', 'ramen', 'kai');
      await assert.rejects(save(s, 'idea', 'ramen', { area: 'x' }, 'sam'), refuses(410, /deleted/));
      await save(s, 'idea', 'ramen', {}, 'sam', true);
      assert.equal((await readAll(s)).find((x) => x.id === 'ramen')!.deletedAt, undefined);
      await remove(s, 'idea', 'ramen', 'kai');
      await erase(s, 'idea', 'ramen');
      const left = JSON.stringify([await readAll(s), await s.log(100)]);
      assert.ok(!/Ramen|1234/.test(left), left);
      assert.ok(/Sam/.test(left));
    });

    it('still lets an expense be edited after someone on it is removed', async () => {
      const s = await seeded();
      await save(s, 'expense', 'e', { title: 'Taxi', yen: 1000, paidBy: 'sam', split: ['sam', 'kai'] }, 'sam');
      await remove(s, 'person', 'kai', 'sam');
      await save(s, 'expense', 'e', { yen: 1200 }, 'sam');
      await save(s, 'expense', 'back', { title: 'Paid back', yen: 600, paidBy: 'kai', split: ['sam'], settle: true }, 'sam');
      await assert.rejects(erase(s, 'person', 'kai'), refuses(400, /not erased/));
    });

    it('checks exact amounts add up, and logs what moved', async () => {
      const s = await seeded();
      const e = { title: 'Izakaya', yen: 1000, paidBy: 'sam', split: ['sam', 'kai'] };
      await save(s, 'expense', 'e', { ...e, amounts: { sam: 400, kai: 600 } }, 'sam');
      await assert.rejects(save(s, 'expense', 'e', { yen: 1200 }, 'sam'), refuses(400, /add up/));
      await assert.rejects(save(s, 'expense', 'f', { ...e, amounts: { sam: 1000 } }, 'sam'), refuses(400, /add up/));
      await save(s, 'idea', 'ramen', { date: '2027-03-16', time: '20:30' }, 'kai');
      assert.equal((await s.log(1))[0].detail, 'now Tue 16 Mar 20:30');
    });

    it('counts attempts', async () => {
      const s = await make!();
      await s.unhit('a');
      assert.equal(await s.hit('a', 60), 1);
      assert.equal(await s.hit('a', 60), 2);
      await s.unhit('a');
      assert.equal(await s.hit('a', 60), 2);
    });

    it('merges days set from two places at once', async () => {
      const s = await seeded();
      await Promise.all([
        save(s, 'days', 'sam', { days: { '2027-03-01': 'in', '2027-03-02': 'in' } }, 'sam'),
        save(s, 'days', 'sam', { days: { '2027-03-10': 'maybe' } }, 'sam'),
      ]);
      const i = (await save(s, 'days', 'sam', { days: { '2027-03-02': null, '2027-03-03': 'out' } }, 'sam')) as any;
      assert.deepEqual(i.days, { '2027-03-01': 'in', '2027-03-10': 'maybe', '2027-03-03': 'out' });
    });

    it('cleans up broken text, and can always erase it', async () => {
      const s = await seeded();
      const text = `Secret 1234 ${'🍜'.repeat(60)}\ud83c\u0007`;
      const c = (await save(s, 'comment', 'c', { idea: 'ramen', person: 'sam', text }, 'sam')) as any;
      assert.ok(c.text.isWellFormed() && !c.text.includes('\u0007'));
      await remove(s, 'comment', 'c', 'sam');
      await erase(s, 'comment', 'c');
      assert.ok(!JSON.stringify(await s.log(100)).includes('Secret'));
      await assert.rejects(save(s, 'todo', 't', { title: 'x', due: '2027-02-30' }, 'sam'), refuses(400, /real date/));
    });
  });
}

it('file store refuses to treat a damaged file as an empty trip', async () => {
  const path = join(await mkdtemp(join(tmpdir(), 'trip-')), 'trip.json');
  await writeFile(path, '{"rev": 3, "items": {');
  await assert.rejects(save(fileStore(path), 'person', 'sam', { name: 'S', line: 0 }, 'sam'));
});

it('never reads a cut-off database reply as an empty trip', async () => {
  const { createServer } = await import('node:http');
  const server = createServer((_, r) => r.end('{"result":["idea:x","{'));
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const s = redisStore(`http://127.0.0.1:${(server.address() as { port: number }).port}`, 't', 'p');
  await assert.rejects(s.all(), /incomplete reply/);
  server.close();
});
