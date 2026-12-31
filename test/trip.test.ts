import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { long, range, runs, todayInJapan } from '../src/lib/dates.ts';
import { toIcs } from '../src/lib/ics.ts';
import type { Item } from '../src/lib/schema.ts';
import { balances, bestDays, calendarDays, everyoneDays, going, nudges, settlements, slotOf, todoState, toTrip, votesFor } from '../src/lib/trip.ts';

let t = 0;
const item = (kind: string, id: string, d: object = {}): Item =>
  ({ kind, id, createdAt: `2027-01-01T00:00:${String(t++ % 60).padStart(2, '0')}Z`, updatedAt: '2027-01-01T00:00:00Z', ...d }) as Item;
const days = (from: string, to: string, v = 'in') => Object.fromEntries(range(from, to).map((d) => [d, v]));

const people = ['a', 'b', 'c'].map((id, i) => item('person', id, { name: id.toUpperCase(), line: i }));
const base = [
  ...people,
  item('days', 'a', { days: days('2027-03-01', '2027-03-19') }),
  item('days', 'b', { days: days('2027-03-05', '2027-03-12') }),
  item('days', 'c', { days: { ...days('2027-03-10', '2027-03-20'), '2027-03-11': 'maybe' } }),
];

describe('dates', () => {
  it('formats and groups', () => {
    assert.equal(long('2027-03-08'), 'Mon 8 Mar');
    assert.equal(runs(['2027-03-01', '2027-03-02', '2027-03-05', '2027-03-31', '2027-04-01']), '1–2 Mar, 5 Mar, 31 Mar – 1 Apr');
    assert.equal(runs([]), '');
  });
  it("uses Japan's date", () => {
    assert.equal(todayInJapan(new Date('2027-03-07T16:00:00Z')), '2027-03-08');
    assert.equal(todayInJapan(new Date('2027-03-07T14:00:00Z')), '2027-03-07');
  });
});

describe('days in town', () => {
  it('finds days everyone is definitely here', () => {
    assert.deepEqual(everyoneDays(toTrip(base)), ['2027-03-10', '2027-03-12']);
  });
  it('stretches the calendar for people who stay on, not for days marked out', () => {
    const d = calendarDays(toTrip([...base, item('person', 'd', { name: 'D', line: 3 }), item('days', 'd', { days: { '2027-03-28': 'in', '2027-05-01': 'out' } })]));
    assert.equal(d[0], '2027-02-27');
    assert.equal(d.at(-1), '2027-03-28');
  });
});

describe('ideas', () => {
  const idea = item('idea', 'x', { title: 'X', category: 'food', slot: 'evening', closed: [3] }) as Item<'idea'>;
  const vote = (p: string, value: string, i = 'x') => item('vote', `${i}.${p}`, { idea: i, person: p, value });
  it('picks days when keen people overlap, skipping shut days', () => {
    // 10 March 2027 is a Wednesday, the only fully shared day besides the 12th.
    const fit = bestDays(toTrip([...base, idea, vote('a', 'want'), vote('b', 'want'), vote('c', 'want')]), idea, '2027-01-01');
    assert.equal(fit[0].date, '2027-03-12');
    assert.deepEqual(fit[0].missing, []);
    assert.ok(!fit.some((f) => f.date === '2027-03-10'));
  });
  it('avoids a clash in the same part of the day and never suggests the past', () => {
    const other = item('idea', 'y', { title: 'Y', category: 'food', date: '2027-03-12', time: '19:00' });
    const all = [...base, idea, other, vote('a', 'want'), vote('b', 'want'), vote('c', 'want')];
    assert.notEqual(bestDays(toTrip(all), idea, '2027-01-01')[0].date, '2027-03-12');
    assert.ok(bestDays(toTrip(all), idea, '2027-03-15').every((f) => f.date >= '2027-03-15'));
  });
  it('ignores votes from people who were removed', () => {
    const v = votesFor(toTrip([...base, idea, vote('zzz', 'want')]), 'x');
    assert.deepEqual([v.want, v.waiting], [[], ['a', 'b', 'c']]);
  });
  it('works out who is going, and lets an RSVP override', () => {
    const on = { ...idea, date: '2027-03-06' } as Item<'idea'>;
    const all = [...base, on, vote('a', 'want'), vote('b', 'want')];
    assert.deepEqual(going(toTrip(all), on), { going: ['a', 'b'], unsure: ['c'], out: [] });
    const r = item('rsvp', 'x.a', { idea: 'x', person: 'a', value: 'out' });
    assert.deepEqual(going(toTrip([...all, r]), on).going, ['b']);
  });
  it('reads the part of the day from the time', () => {
    assert.deepEqual(['09:00', '12:00', '19:30', '23:00', '02:00'].map((time) => slotOf({ time })), ['morning', 'afternoon', 'evening', 'late', 'late']);
  });
});

describe('money', () => {
  const pay = (id: string, yen: number, paidBy: string, split: string[]) => item('expense', id, { title: id, yen, paidBy, split });
  it('always sums to zero, odd yen included', () => {
    for (const yen of [1, 2, 100, 1000, 9999]) {
      const net = balances(toTrip([...people, pay(`e${yen}`, yen, 'a', ['a', 'b', 'c'])]));
      assert.equal([...net.values()].reduce((x, y) => x + y, 0), 0);
    }
  });
  it('settles everyone up', () => {
    const list = [...people, pay('e1', 9000, 'a', ['a', 'b', 'c']), pay('e2', 3000, 'b', ['a', 'b', 'c'])];
    const due = settlements(toTrip(list));
    assert.deepEqual(due, [{ from: 'c', to: 'a', yen: 4000 }, { from: 'b', to: 'a', yen: 1000 }]);
    const paid = due.map((s, i) => item('expense', `s${i}`, { title: 'Paid back', yen: s.yen, paidBy: s.from, split: [s.to], settle: true }));
    assert.deepEqual(settlements(toTrip([...list, ...paid])), []);
  });
});

describe('to-dos and nudges', () => {
  it('tracks "everyone" to-dos per person', () => {
    const todo = item('todo', 't', { title: 'eSIM', who: 'each' }) as Item<'todo'>;
    const all = [...base, todo, item('tick', 't.a', { todo: 't', person: 'a' })];
    assert.deepEqual(todoState(toTrip(all), todo), { done: false, left: ['b', 'c'] });
    assert.ok(nudges(toTrip(all), 'b', '2027-02-01').some((n) => n.key === 'todo'));
    assert.ok(!nudges(toTrip(all), 'a', '2027-02-01').some((n) => n.key === 'todo'));
  });
  it('asks for days first', () => {
    assert.equal(nudges(toTrip(people), 'a', '2027-02-01')[0].key, 'days');
  });
});

describe('calendar feed', () => {
  const idea = item('idea', 'x', { title: 'Den, Jingumae; 予約', category: 'food', date: '2027-03-08', time: '19:00', notes: 'line one\nline two '.repeat(8) });
  it('writes valid, folded, UTC events', () => {
    const ics = toIcs(toTrip([...base, idea]));
    assert.match(ics, /DTSTART:20270308T100000Z\r\n/);
    assert.match(ics, /SUMMARY:Den\\, Jingumae\\; 予約/);
    assert.ok(ics.split('\r\n').every((l) => Buffer.byteLength(l) <= 75));
    assert.ok(ics.endsWith('END:VCALENDAR\r\n'));
  });
  it('drops plans that person said no to', () => {
    const no = item('rsvp', 'x.a', { idea: 'x', person: 'a', value: 'out' });
    assert.ok(!toIcs(toTrip([...base, idea, no]), 'a').includes('Den'));
    assert.ok(toIcs(toTrip([...base, idea, no]), 'b').includes('Den'));
  });
});
