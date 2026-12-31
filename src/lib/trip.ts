/** Everything worked out FROM the stored items. Pure, so it can be tested. */
import { EVENT, addDays, range, weekday } from './dates.ts';
import type { Item, Kind, Slot } from './schema.ts';
import { SLOTS } from './schema.ts';

export type Trip = { [K in Kind]: Item<K>[] };

const EMPTY = (): Trip => ({
  person: [], days: [], travel: [], stay: [], idea: [], vote: [], rsvp: [],
  comment: [], expense: [], todo: [], tick: [], note: [],
});

/** Group live items by kind, oldest first. Deleted ones are left out. */
export function toTrip(items: Item[]): Trip {
  const trip = EMPTY();
  const live = items.filter((i) => !i.deletedAt);
  live.sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
  for (const i of live) (trip[i.kind] as Item[] | undefined)?.push(i);
  return trip;
}

// --- Days in town ------------------------------------------------------------

export type Presence = 'in' | 'maybe' | 'out' | 'unset';

export const presence = (trip: Trip, person: string, day: string): Presence =>
  trip.days.find((d) => d.id === person)?.days[day] ?? 'unset';

export const hasSetDays = (trip: Trip, person: string): boolean =>
  Object.values(trip.days.find((d) => d.id === person)?.days ?? {}).some((v) => v !== 'out');

/**
 * The days the calendar shows: the event with a little either side, stretched
 * to reach anything anyone has actually entered. People arrive early and stay
 * for the blossom, so this is never locked to the event.
 */
export function calendarDays(trip: Trip): string[] {
  let from = addDays(EVENT.start, -2);
  let to = addDays(EVENT.end, 2);
  const reach = (d?: string) => {
    if (!d) return;
    if (d < from) from = d;
    if (d > to) to = d;
  };
  for (const d of trip.days)
    for (const [day, v] of Object.entries(d.days)) if (v !== 'out') reach(day);
  trip.idea.forEach((i) => reach(i.date));
  trip.travel.forEach((t) => reach(t.date));
  trip.stay.forEach((s) => (reach(s.from), reach(s.to)));
  return range(from, to);
}

export function whoIsIn(trip: Trip, day: string): { in: string[]; maybe: string[]; unset: string[] } {
  const by = (p: Presence) =>
    trip.person.filter((x) => presence(trip, x.id, day) === p).map((x) => x.id);
  return { in: by('in'), maybe: by('maybe'), unset: by('unset') };
}

/** Days every single person is definitely in town. */
export const everyoneDays = (trip: Trip): string[] =>
  trip.person.length < 2
    ? []
    : calendarDays(trip).filter((d) => whoIsIn(trip, d).in.length === trip.person.length);

// --- Ideas -------------------------------------------------------------------

export const votesFor = (trip: Trip, idea: string) => {
  const live = new Set(trip.person.map((p) => p.id));
  const votes = trip.vote.filter((v) => v.idea === idea && live.has(v.person));
  const by = (value: string) => votes.filter((v) => v.value === value).map((v) => v.person);
  const voted = new Set(votes.map((v) => v.person));
  return {
    want: by('want'),
    maybe: by('maybe'),
    pass: by('pass'),
    waiting: trip.person.filter((p) => !voted.has(p.id)).map((p) => p.id),
  };
};

export const score = (trip: Trip, idea: string): number => {
  const v = votesFor(trip, idea);
  return v.want.length * 2 + v.maybe.length - v.pass.length;
};

export const slotOf = (i: { time?: string; slot?: Slot }): Slot | undefined =>
  i.time ? [...SLOTS].reverse().find((s) => i.time! >= s.from)?.key ?? 'late' : i.slot;

/**
 * Who's going to something on the calendar. An RSVP wins; otherwise anyone
 * who's in town and didn't pass on it is assumed to be coming if they were
 * keen, and "not sure" if they never said.
 */
export function going(trip: Trip, idea: Item<'idea'>) {
  const out = { going: [] as string[], unsure: [] as string[], out: [] as string[] };
  const votes = votesFor(trip, idea.id);
  for (const p of trip.person) {
    const r = trip.rsvp.find((x) => x.idea === idea.id && x.person === p.id)?.value;
    const here = idea.date ? presence(trip, p.id, idea.date) : 'unset';
    if (r) out[r].push(p.id);
    else if (here === 'out' || votes.pass.includes(p.id)) out.out.push(p.id);
    else if (votes.want.includes(p.id) && here === 'in') out.going.push(p.id);
    else out.unsure.push(p.id);
  }
  return out;
}

export interface DayFit {
  date: string;
  score: number;
  here: string[];
  maybe: string[];
  /** Keen people who'd miss it. */
  missing: string[];
  /** Other plans in the same part of the day. */
  clashes: string[];
}

/**
 * The best days for an idea: the most keen people in town, with that part of
 * the day still free. Shut days and past days never come up. With no votes yet
 * it plans for everybody.
 */
export function bestDays(trip: Trip, idea: Item<'idea'>, today: string, limit = 4): DayFit[] {
  const v = votesFor(trip, idea.id);
  const keen = v.want.length + v.maybe.length > 0
    ? [...v.want, ...v.maybe]
    : trip.person.map((p) => p.id).filter((p) => !v.pass.includes(p));
  if (keen.length === 0) return [];
  const slot = slotOf(idea);

  return calendarDays(trip)
    .filter((d) => d >= today && !idea.closed?.includes(weekday(d)))
    .map((d) => {
      const here = keen.filter((p) => presence(trip, p, d) === 'in');
      const maybe = keen.filter((p) => presence(trip, p, d) === 'maybe');
      const sameDay = trip.idea.filter((o) => o.date === d && o.id !== idea.id);
      // A day trip takes the whole day; otherwise only the same slot clashes.
      const clashes = sameDay.filter((o) => {
        if (idea.category === 'daytrip' || o.category === 'daytrip') return true;
        const other = slotOf(o);
        return !!slot && !!other && slot === other;
      });
      return {
        date: d,
        here,
        maybe,
        missing: keen.filter((p) => !here.includes(p) && !maybe.includes(p)),
        clashes: clashes.map((c) => c.title),
        score: here.length * 10 + maybe.length * 4 - clashes.length * 12 - sameDay.length,
      };
    })
    .filter((f) => f.here.length + f.maybe.length > 0)
    .sort((a, b) => b.score - a.score || a.date.localeCompare(b.date))
    .slice(0, limit);
}

// --- Money -------------------------------------------------------------------

/** Positive = owed money, negative = owes it. Always sums to zero. */
export function balances(trip: Trip): Map<string, number> {
  const net = new Map(trip.person.map((p) => [p.id, 0]));
  const add = (p: string, n: number) => net.set(p, (net.get(p) ?? 0) + n);
  for (const e of trip.expense) {
    const split = [...new Set(e.split)].sort();
    const each = Math.floor(e.yen / split.length);
    const spare = e.yen - each * split.length;
    add(e.paidBy, e.yen);
    // Odd yen go to different people depending on the expense, not always the
    // same unlucky first name.
    const offset = [...e.id].reduce((n, c) => n + c.charCodeAt(0), 0) % split.length;
    split.forEach((p, i) =>
      add(p, -(each + ((i - offset + split.length) % split.length < spare ? 1 : 0)))
    );
  }
  return net;
}

/** The fewest sensible payments that clear the balances. */
export function settlements(trip: Trip): { from: string; to: string; yen: number }[] {
  const net = [...balances(trip)].filter(([, n]) => n !== 0);
  const owed = net.filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]);
  const owing = net.filter(([, n]) => n < 0).map(([p, n]) => [p, -n] as [string, number]).sort((a, b) => b[1] - a[1]);
  const out: { from: string; to: string; yen: number }[] = [];
  let i = 0;
  let j = 0;
  while (i < owing.length && j < owed.length) {
    const yen = Math.min(owing[i][1], owed[j][1]);
    out.push({ from: owing[i][0], to: owed[j][0], yen });
    owing[i][1] -= yen;
    owed[j][1] -= yen;
    if (owing[i][1] === 0) i++;
    if (owed[j][1] === 0) j++;
  }
  return out;
}

// --- To-dos ------------------------------------------------------------------

export function todoState(trip: Trip, todo: Item<'todo'>) {
  const ticks = trip.tick.filter((t) => t.todo === todo.id);
  if (todo.who === 'each') {
    const left = trip.person.filter((p) => !ticks.some((t) => t.id === `${todo.id}.${p.id}`));
    return { done: trip.person.length > 0 && left.length === 0, left: left.map((p) => p.id) };
  }
  const done = ticks.some((t) => t.id === `${todo.id}.all`);
  return { done, left: done || !todo.who ? [] : [todo.who] };
}

// --- What's waiting on you ---------------------------------------------------

export interface Nudge {
  key: string;
  text: string;
  to: 'days' | 'ideas' | 'calendar' | 'todos' | 'money' | 'info';
  urgent?: boolean;
}

/** One list per person, so nobody has to do the chasing. */
export function nudges(trip: Trip, me: string, today: string): Nudge[] {
  const out: Nudge[] = [];
  const n = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;
  if (!hasSetDays(trip, me)) {
    out.push({ key: 'days', text: "Say which days you're in town", to: 'days', urgent: true });
  }
  const soon = addDays(today, 7);
  for (const i of trip.idea) {
    if (i.needsBooking && !i.bookedBy && i.bookBy && i.bookBy <= soon && (!i.date || i.date >= today)) {
      out.push({
        key: `book-${i.id}`,
        text: `${i.title} needs booking ${i.bookBy < today ? '(deadline passed)' : `by ${i.bookBy.slice(5).replace('-', '/')}`}`,
        to: 'ideas',
        urgent: true,
      });
    }
  }
  const toVote = trip.idea.filter(
    (i) => i.category !== 'event' && (!i.date || i.date >= today) && votesFor(trip, i.id).waiting.includes(me)
  );
  if (toVote.length) out.push({ key: 'vote', text: `Vote on ${n(toVote.length, 'idea', 'ideas')}`, to: 'ideas' });
  const unsure = trip.idea.filter((i) => i.date && i.date >= today && i.category !== 'event' && going(trip, i).unsure.includes(me) && !toVote.includes(i));
  if (unsure.length) out.push({ key: 'rsvp', text: `Say if you're coming to ${n(unsure.length, 'plan', 'plans')}`, to: 'calendar' });
  const mine = trip.todo.filter((t) => todoState(trip, t).left.includes(me));
  if (mine.length) {
    out.push({
      key: 'todo',
      text: `${n(mine.length, 'to-do', 'to-dos')} of yours left`,
      to: 'todos',
      urgent: mine.some((t) => t.due && t.due <= soon),
    });
  }
  const owe = settlements(trip).filter((s) => s.from === me).reduce((sum, s) => sum + s.yen, 0);
  if (owe > 0) out.push({ key: 'owe', text: `You owe ¥${owe.toLocaleString('en-US')}`, to: 'money' });
  return out.sort((a, b) => Number(!!b.urgent) - Number(!!a.urgent));
}
