import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import { erase, readAll, Refused, remove, save } from '../src/server/items.ts';
import { fileStore, redisStore, type Store } from '../src/server/store.ts';
import { haveRedis, startRedis } from './redis.ts';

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
