import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { long, range, runs, todayInJapan } from '../src/lib/dates.ts';
import { toIcs } from '../src/lib/ics.ts';
import type { Item } from '../src/lib/schema.ts';
import { balances, bedlessNights, bestDays, byArea, catchUp, nearby, sharers, stayFit, dayTrouble, dayWarnings, matches, missingTravel, calendarDays, everyoneDays, doubleBooked, going, move, nudges, recent, settlements, slotOf, todoState, toTrip, toVote, votesFor, mergeDays, setSpan } from '../src/lib/trip.ts';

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
  it('treats days outside a stay as away, but only once a stay is set', () => {
    const on = item('idea', 'z', { title: 'Z', category: 'food', date: '2027-03-16' }) as Item<'idea'>;
    const t = toTrip([...base, item('person', 'd', { name: 'D', line: 4 }), on]);
    assert.deepEqual(going(t, on), { going: [], unsure: ['a', 'c', 'd'], out: ['b'] });
  });
  it('replaces a stay instead of adding to it, and keeps maybes', () => {
    const t = toTrip([...people, item('days', 'a', { days: { ...days('2027-03-01', '2027-03-19'), '2027-03-20': 'maybe' } })]);
    const was = t.days[0].days;
    assert.deepEqual(mergeDays(was, setSpan(t, 'a', range('2027-03-04', '2027-03-06'), 'in')), { ...days('2027-03-04', '2027-03-06'), '2027-03-20': 'maybe' });
    assert.deepEqual(setSpan(t, 'a', ['2027-03-10'], 'out'), { '2027-03-10': 'out' });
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
  it('only calls it a clash when someone keen is already going', () => {
    const other = item('idea', 'y', { title: 'Y', category: 'food', date: '2027-03-12', time: '19:00' });
    const all = [...base, idea, other, vote('a', 'want'), vote('b', 'want'), vote('c', 'want', 'y')];
    assert.deepEqual(bestDays(toTrip(all), idea, '2027-03-12', 1)[0].clashes, []);
    const both = toTrip([...all, vote('a', 'want', 'y')]);
    assert.deepEqual(bestDays(both, idea, '2027-03-12', 9).find((f) => f.date === '2027-03-12')!.clashes, ['Y']);
    assert.deepEqual(doubleBooked(both, { ...idea, date: '2027-03-12', time: '20:00' } as Item<'idea'>, 'a').map((i) => i.id), ['y']);
    assert.deepEqual(doubleBooked(both, { ...idea, date: '2027-03-12', time: '22:00' } as Item<'idea'>, 'a'), []);
  });
  it("doesn't count someone who hasn't landed yet", () => {
    const t = item('travel', 't', { person: 'a', direction: 'arrive', date: '2027-03-01', time: '18:30', text: 'x' });
    const one = [...base, idea, vote('a', 'want')];
    assert.equal(bestDays(toTrip(one), idea, '2027-03-01')[0].date, '2027-03-01');
    assert.equal(bestDays(toTrip([...one, t]), idea, '2027-03-01')[0].date, '2027-03-02');
  });
  it('says who has not set days, not that they would miss it', () => {
    const f = bestDays(toTrip([...base, item('person', 'd', { name: 'D', line: 4 }), idea, vote('a', 'want'), vote('d', 'want')]), idea, '2027-03-01')[0];
    assert.deepEqual([f.unknown, f.missing], [['d'], []]);
  });
  it('drops a booking and old answers when a plan moves', () => {
    const on = { ...idea, date: '2027-03-06', time: '19:00', bookedBy: 'a' } as Item<'idea'>;
    assert.equal(move(on, '2027-03-06', '19:00').unbook, false);
    assert.deepEqual(move(on, '2027-03-07', '19:00').change, { date: '2027-03-07', time: '19:00', bookedBy: null, bookingNote: null, needsBooking: true });
    const r = item('rsvp', 'x.c', { idea: 'x', person: 'c', value: 'going', date: '2027-03-06' });
    assert.deepEqual(going(toTrip([...base, on, r]), on).going, ['c']);
    assert.deepEqual(going(toTrip([...base, on, r]), { ...on, date: '2027-03-07' } as Item<'idea'>).going, []);
  });
  it('avoids a clash in the same part of the day and never suggests the past', () => {
    const other = item('idea', 'y', { title: 'Y', category: 'food', date: '2027-03-12', time: '19:00' });
    const all = [...base, idea, other, vote('a', 'want'), vote('b', 'want'), vote('c', 'want'), vote('a', 'want', 'y')];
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
    assert.deepEqual(going(toTrip(all), on), { going: ['a', 'b'], unsure: [], out: ['c'] });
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
  it('takes exact amounts', () => {
    const e = item('expense', 'e', { title: 'x', yen: 1000, paidBy: 'a', split: ['a', 'b'], amounts: { a: 300, b: 700 } });
    assert.deepEqual([...balances(toTrip([...people, e]))], [['a', 700], ['b', -700], ['c', 0]]);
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
  it('chases whoever said they would book, or everyone if nobody did', () => {
    const i = item('idea', 'k', { title: 'K', category: 'food', needsBooking: true, date: '2027-03-06' });
    const has = (extra: object, who: string, day: string) => nudges(toTrip([...base, { ...i, ...extra } as Item]), who, day).some((n) => n.key === 'book-k');
    assert.deepEqual([has({}, 'a', '2027-03-01'), has({}, 'b', '2027-03-01'), has({}, 'a', '2027-02-01')], [true, true, false]);
    assert.deepEqual([has({ booker: 'b' }, 'a', '2027-03-01'), has({ booker: 'b' }, 'b', '2027-03-01')], [false, true]);
  });
  it('finds nights with no bed, not counting the day they leave', () => {
    const stay = (d: object) => item('stay', `s${t}`, { name: 'Flat', from: '2027-03-05', to: '2027-03-10', ...d });
    const nights = (who: string, ...more: Item[]) => runs(bedlessNights(toTrip([...base, ...more]), who));
    assert.equal(nights('b'), '5–11 Mar');
    assert.equal(nights('b', stay({ people: ['b'] })), '10–11 Mar');
    assert.equal(nights('b', stay({ people: ['a'] })), '5–11 Mar');
    assert.equal(nights('b', stay({}), stay({ from: '2027-03-10', to: '2027-03-12' })), '');
    // A "maybe" day isn't worth nagging about, and nor is someone who hasn't said.
    assert.equal(nights('c'), '12–19 Mar');
    assert.deepEqual(bedlessNights(toTrip(people), 'a'), []);
    assert.equal(runs(bedlessNights(toTrip(base), 'b', '2027-03-11')), '11 Mar');
    const bed = nudges(toTrip(base), 'b', '2027-02-01').find((n) => n.key === 'bed')!;
    assert.deepEqual([bed.text, bed.urgent], ['Nowhere to stay for 7 nights: 5–11 Mar', false]);
  });
  it('asks only people who want to share about places to stay', () => {
    const who = (id: string, sharing?: boolean) => ({ ...people.find((p) => p.id === id)!, sharing }) as Item;
    const flat = item('idea', 'flat', { title: 'Flat', category: 'stay', from: '2027-03-05', to: '2027-03-10', yen: 100_000, sleeps: 1 }) as Item<'idea'>;
    const vote = (p: string) => item('vote', `flat.${p}`, { idea: 'flat', person: p, value: 'want' });
    const mix = [...base.filter((i) => i.kind === 'days'), who('a', true), who('b', true), who('c', false), flat];
    const trip = toTrip(mix);
    const asked = (t: typeof trip) => ['a', 'b', 'c'].filter((p) => toVote(t, p, '2027-02-01').length);
    assert.deepEqual(asked(trip), ['a', 'b']);
    assert.deepEqual(votesFor(trip, 'flat').waiting, ['a', 'b']);
    assert.deepEqual(asked(toTrip([...base, flat])), []);
    assert.equal(runs(sharers(trip).find((p) => p.id === 'b')!.nights), '5–11 Mar');
    assert.deepEqual(nudges(trip, 'a', '2027-02-01').filter((n) => n.key.startsWith('vote')).map((n) => [n.text, n.to]), [['Vote on 1 place to stay', 'stays']]);
    // Someone who is sorted isn't chased about a bed, and their old vote doesn't count.
    assert.ok(!nudges(trip, 'c', '2027-02-01').some((n) => n.key === 'bed'));
    const voted = toTrip([...mix, vote('a'), vote('b'), vote('c')]);
    assert.deepEqual(votesFor(voted, 'flat').want, ['a', 'b']);
    assert.deepEqual(matches(voted, 'a'), []);
    assert.deepEqual(bestDays(voted, flat, '2027-02-01'), []);
    const fit = stayFit(voted, flat);
    assert.deepEqual([fit.nights, fit.each, fit.split, fit.full], [5, 20_000, 1, true]);
    assert.deepEqual(fit.short.map((p) => `${p.id} ${runs(p.nights)}`), ['a 1–4 Mar, 10–18 Mar', 'b 10–11 Mar']);
    // One early vote is priced for everybody sharing who hasn't passed.
    const early = stayFit(toTrip([...mix, vote('a')]), { ...flat, sleeps: 4 });
    assert.deepEqual([early.split, early.each], [2, 10_000]);
    // Booked, it stops being a question.
    const booked = toTrip([...mix, item('stay', 'flat', { name: 'Flat', from: '2027-03-05', to: '2027-03-10', people: ['a'] })]);
    assert.deepEqual(asked(booked), []);
    assert.deepEqual(stayFit(trip, { ...flat, from: undefined, yen: undefined }), { nights: 0, each: 0, split: 1, full: false, short: [] });
  });
  it('groups ideas by area however it was typed', () => {
    const idea = (id: string, area?: string, d: object = {}) => item('idea', id, { title: id, category: 'food', area, ...d }) as Item<'idea'>;
    const all = [idea('none'), idea('g1', 'ginza'), idea('s', 'Shibuya'), idea('g2', ' ginza, Chuo'), idea('bed', 'Ginza', { category: 'stay' })];
    assert.deepEqual(byArea(all.slice(0, 4)).map((g) => [g.area, g.ideas.map((i) => i.id)]), [['Ginza', ['g1', 'g2']], ['Shibuya', ['s']], ['', ['none']]]);
    assert.deepEqual(nearby(toTrip(all), all[1]).map((i) => i.id), ['g2']);
    assert.deepEqual(nearby(toTrip(all), all[0]), []);
  });
  it('asks for travel until both ways are in, or it has happened', () => {
    const go = (direction: string) => item('travel', direction, { person: 'b', direction, date: '2027-03-05', text: 'Flight' });
    const missing = (today: string, ...more: Item[]) => missingTravel(toTrip([...base, ...more]), 'b', today);
    assert.deepEqual(missing('2027-02-01'), ['arrive', 'leave']);
    assert.deepEqual(missing('2027-02-01', go('arrive')), ['leave']);
    assert.deepEqual(missing('2027-02-01', go('arrive'), go('leave')), []);
    assert.deepEqual(missing('2027-03-08'), ['leave']);
    assert.deepEqual(missing('2027-03-13'), []);
    assert.deepEqual(missingTravel(toTrip(people), 'a', '2027-02-01'), []);
  });
  it('warns about a day that is shut or that someone keen would miss', () => {
    const i = item('idea', 'r', { title: 'Ramen', category: 'food', closed: [1], date: '2027-03-15' }) as Item<'idea'>;
    const vote = item('vote', 'r.b', { idea: 'r', person: 'b', value: 'want' });
    const trip = toTrip([...base, i, vote]);
    assert.deepEqual(dayTrouble(trip, i, '2027-03-15'), { shut: true, away: ['b'] });
    assert.deepEqual(dayTrouble(trip, i, '2027-03-09'), { shut: false, away: [] });
    assert.deepEqual(dayWarnings(trip, i), ['Ramen is shut on Mon 15 Mar.', "B wanted this but won't be in town for it on Mon 15 Mar."]);
    const yes = item('rsvp', 'r.b', { idea: 'r', person: 'b', value: 'going', date: '2027-03-15' });
    assert.deepEqual(dayTrouble(toTrip([...base, i, vote, yes]), i, '2027-03-15').away, []);
  });
  it('deals out only ideas that still need a vote, and finds matches', () => {
    const idea = (id: string, d: object = {}) => item('idea', id, { title: id, category: 'food', ...d });
    const vote = (id: string, person: string, value = 'want') => item('vote', `${id}.${person}`, { idea: id, person, value });
    const trip = toTrip([
      ...base, idea('new'), idea('voted'), vote('voted', 'a'), idea('gone', { date: '2027-03-02' }), idea('talk', { category: 'event' }),
      idea('soon', { date: '2027-03-08' }), idea('yes', { date: '2027-03-08' }), item('rsvp', 'yes.a', { idea: 'yes', person: 'a', value: 'going', date: '2027-03-08' }),
    ]);
    assert.deepEqual(toVote(trip, 'a', '2027-03-05').map((i) => i.id).sort(), ['new', 'soon']);
    const both = toTrip([
      ...base, idea('two'), vote('two', 'a'), vote('two', 'b'), idea('all'), vote('all', 'a'), vote('all', 'b'), vote('all', 'c'),
      idea('mine'), vote('mine', 'a'), vote('mine', 'b', 'pass'), idea('theirs'), vote('theirs', 'b'), vote('theirs', 'c'),
      idea('set', { date: '2027-03-08' }), vote('set', 'a'), vote('set', 'b'),
    ]);
    assert.deepEqual(matches(both, 'a').map((i) => i.id), ['all', 'two']);
  });
  it('gathers what friends said and changed by idea, since you last looked', () => {
    const at = (h: number) => `2027-02-01T${String(h).padStart(2, '0')}:00:00Z`;
    const idea = (id: string) => item('idea', id, { title: id, category: 'food' });
    const by = (kind: string, id: string, who: string, h: number, d: object) => item(kind, id, { ...d, person: who, updatedBy: who, updatedAt: at(h) });
    const trip = toTrip([
      ...base, idea('ramen'), idea('sushi'), idea('bar'), idea('quiet'),
      by('comment', 'c1', 'b', 5, { idea: 'ramen', text: 'old' }), by('comment', 'c2', 'b', 7, { idea: 'ramen', text: 'new' }), by('comment', 'c3', 'a', 8, { idea: 'ramen', text: 'mine' }),
      by('vote', 'ramen.a', 'a', 1, { idea: 'ramen', value: 'want' }), by('vote', 'ramen.c', 'c', 7, { idea: 'ramen', value: 'want' }), by('vote', 'ramen.b', 'b', 7, { idea: 'ramen', value: 'pass' }),
      // Not voted on yet, so who's keen stays a surprise for swiping.
      by('vote', 'sushi.b', 'b', 9, { idea: 'sushi', value: 'want' }),
    ]);
    const log = [
      { at: at(9), by: 'b', kind: 'idea' as const, id: 'bar', detail: 'now Fri 5 Mar 19:00' },
      { at: at(8), by: 'b', kind: 'idea' as const, id: 'bar', detail: 'now Thu 4 Mar' },
      { at: at(9), by: 'a', kind: 'idea' as const, id: 'quiet', detail: 'now Fri 5 Mar' },
    ];
    const news = catchUp(trip, log, 'a', () => at(6));
    assert.deepEqual(news.map((n) => [n.idea.id, n.comments.map((c) => c.text), n.keen, n.change]), [
      ['bar', [], [], 'now Fri 5 Mar 19:00'],
      ['ramen', ['new'], ['c'], undefined],
    ]);
    // Reading one row clears it and nothing else.
    assert.deepEqual(catchUp(trip, log, 'a', (id) => (id === 'bar' ? news[0].at : at(6))).map((n) => n.idea.id), ['ramen']);
  });
  it('keeps real changes in the log however much people swipe', () => {
    const log = [...Array.from({ length: 200 }, () => ({ kind: 'vote' as const, n: 0 })), { kind: 'idea' as const, n: 1 }];
    assert.deepEqual([recent(log).length, recent(log).at(-1)!.n], [81, 1]);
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
  it('repeats multi-day events', () => {
    assert.match(toIcs(toTrip([...base, { ...idea, until: '2027-03-12' } as Item])), /RRULE:FREQ=DAILY;COUNT=5\r\n/);
  });
  it('drops plans that person said no to', () => {
    const no = item('rsvp', 'x.a', { idea: 'x', person: 'a', value: 'out' });
    assert.ok(!toIcs(toTrip([...base, idea, no]), 'a').includes('Den'));
    assert.ok(toIcs(toTrip([...base, idea, no]), 'b').includes('Den'));
  });
});
