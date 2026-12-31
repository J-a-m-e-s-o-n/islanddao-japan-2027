/** Everything worked out FROM the stored items. Pure, so it can be tested. */
import { EVENT, addDays, daysBetween, long, range, runs, short, weekday } from './dates.ts';
import type { Item, Kind, Slot } from './schema.ts';
import { PAIRED, SLOTS } from './schema.ts';

export type Trip = { [K in Kind]: Item<K>[] };

const EMPTY = (): Trip => ({
  person: [], days: [], travel: [], stay: [], idea: [], vote: [], rsvp: [],
  comment: [], expense: [], todo: [], tick: [], note: [], photo: [],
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

export const hasSetDays = (trip: Trip, person: string): boolean =>
  Object.values(trip.days.find((d) => d.id === person)?.days ?? {}).some((v) => v !== 'out');

/**
 * Once someone has said when they're here, a day they didn't mention is a day
 * they're away. "unset" is only for people who haven't answered at all.
 */
export const presence = (trip: Trip, person: string, day: string): Presence =>
  trip.days.find((d) => d.id === person)?.days[day] ?? (hasSetDays(trip, person) ? 'out' : 'unset');

export type DayMark = 'in' | 'maybe' | 'out';
/** Only the days that change; null forgets one. The server merges it in. */
export type DayChange = Record<string, DayMark | null>;

export const mergeDays = (cur: Record<string, DayMark> = {}, change: DayChange): Record<string, DayMark> =>
  Object.fromEntries(Object.entries({ ...cur, ...change }).filter(([, v]) => v !== null)) as Record<string, DayMark>;

/**
 * The change when someone says "I'm in town from–to". That's their stay, so
 * days outside it stop counting; "maybe" and "away" only touch what they name.
 */
export function setSpan(trip: Trip, person: string, days: string[], mark: DayMark): DayChange {
  const cur = trip.days.find((d) => d.id === person)?.days ?? {};
  const cleared = mark === 'in' ? Object.keys(cur).filter((d) => cur[d] === 'in') : [];
  return { ...Object.fromEntries(cleared.map((d) => [d, null])), ...Object.fromEntries(days.map((d) => [d, mark])) };
}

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
  trip.idea.forEach((i) => (reach(i.date), reach(i.until)));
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
  // Where the others sleep isn't up to someone who has their own place.
  const bed = trip.idea.find((i) => i.id === idea)?.category === 'stay';
  const live = new Set(trip.person.filter((p) => !bed || p.sharing !== false).map((p) => p.id));
  const votes = trip.vote.filter((v) => v.idea === idea && live.has(v.person));
  const by = (value: string) => votes.filter((v) => v.value === value).map((v) => v.person);
  const voted = new Set(votes.map((v) => v.person));
  return {
    want: by('want'),
    maybe: by('maybe'),
    pass: by('pass'),
    waiting: trip.person.filter((p) => !voted.has(p.id) && (!bed || p.sharing)).map((p) => p.id),
  };
};

export const score = (trip: Trip, idea: string): number => {
  const v = votesFor(trip, idea);
  return v.want.length * 2 + v.maybe.length - v.pass.length;
};

export const slotOf = (i: { time?: string; slot?: Slot }): Slot | undefined =>
  i.time ? [...SLOTS].reverse().find((s) => i.time! >= s.from)?.key ?? 'late' : i.slot;

/** On the calendar that day, counting every day of something multi-day. */
export const isOn = (i: Item<'idea'>, day: string): boolean =>
  !!i.date && i.date <= day && day <= (i.until ?? i.date);

/** The last day it's still relevant. */
export const lastDay = (i: Item<'idea'>): string | undefined => i.until ?? i.date;

/** "19:00", "Evening", or nothing. For sorting, `sortTime` fills the gaps. */
export const sortTime = (i: { time?: string; slot?: Slot }): string =>
  i.time ?? SLOTS.find((s) => s.key === i.slot)?.from ?? '99';

const minutes = (t: string) => +t.slice(0, 2) * 60 + +t.slice(3);

/** Could one person do both on the same day? */
function sameTime(a: Item<'idea'>, b: Item<'idea'>): boolean {
  if (a.category === 'daytrip' || b.category === 'daytrip') {
    const other = a.category === 'daytrip' ? b : a;
    return slotOf(other) !== 'late';
  }
  if (a.time && b.time) return Math.abs(minutes(a.time) - minutes(b.time)) < 120;
  const [x, y] = [slotOf(a), slotOf(b)];
  return !!x && x === y;
}

/** Other plans this person is down for at the same time. */
export const doubleBooked = (trip: Trip, idea: Item<'idea'>, person: string): Item<'idea'>[] =>
  !idea.date
    ? []
    : trip.idea.filter(
        (o) => o.id !== idea.id && isOn(o, idea.date!) && sameTime(idea, o) && going(trip, o, idea.date).going.includes(person)
      );

/**
 * What to save when a plan moves. A booking was for the old day and time, so it
 * doesn't come along unless someone says the restaurant moved it too.
 */
export function move(idea: Item<'idea'>, date: string | null, time: string | null) {
  const moved = !!idea.date && (idea.date !== date || (idea.time ?? null) !== time);
  const unbook = moved && !!idea.bookedBy;
  return {
    unbook,
    change: {
      date,
      time,
      ...(idea.until && (!date || idea.until < date) ? { until: null } : {}),
      ...(unbook ? { bookedBy: null, bookingNote: null, needsBooking: true } : {}),
    },
  };
}

/**
 * Who's going to something on the calendar. An RSVP wins; otherwise anyone
 * who's in town and didn't pass on it is assumed to be coming if they were
 * keen, and "not sure" if they never said.
 */
export function going(trip: Trip, idea: Item<'idea'>, day: string | undefined = idea.date) {
  const out = { going: [] as string[], unsure: [] as string[], out: [] as string[] };
  const votes = votesFor(trip, idea.id);
  for (const p of trip.person) {
    const answer = trip.rsvp.find((x) => x.idea === idea.id && x.person === p.id);
    const r = answer && (!answer.date || answer.date === idea.date) ? answer.value : undefined;
    const here = day ? presence(trip, p.id, day) : 'unset';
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
  /** Keen people who haven't said when they're here. */
  unknown: string[];
  /** Plans at the same time that someone keen is already going to. */
  clashes: string[];
}

/** In town that day, and not still on a plane for that part of it. */
function presentFor(trip: Trip, person: string, day: string, slot?: Slot): Presence {
  const p = presence(trip, person, day);
  if ((p !== 'in' && p !== 'maybe') || !slot) return p;
  const from = SLOTS.find((s) => s.key === slot)!.from;
  const late = trip.travel.some(
    (t) => t.person === person && t.date === day && !!t.time &&
      (t.direction === 'arrive' ? t.time > from : t.time <= from)
  );
  return late ? 'out' : p;
}

/**
 * The best days for an idea: the most keen people in town, with that part of
 * the day still free. Shut days and past days never come up. With no votes yet
 * it plans for everybody.
 */
export function bestDays(trip: Trip, idea: Item<'idea'>, today: string, limit = 4): DayFit[] {
  if (idea.category === 'stay') return [];
  const v = votesFor(trip, idea.id);
  const keen = v.want.length + v.maybe.length > 0
    ? [...v.want, ...v.maybe]
    : trip.person.map((p) => p.id).filter((p) => !v.pass.includes(p));
  if (keen.length === 0) return [];
  const slot = slotOf(idea);

  return calendarDays(trip)
    .filter((d) => d >= today && !idea.closed?.includes(weekday(d)))
    .map((d) => {
      const by = (x: Presence) => keen.filter((p) => presentFor(trip, p, d, slot) === x);
      const here = by('in');
      const maybe = by('maybe');
      const sameDay = trip.idea.filter((o) => isOn(o, d) && o.id !== idea.id);
      // Two groups doing different things is fine. It only clashes if someone
      // who wants this is already going to the other.
      const clashes = sameDay.filter((o) => sameTime(idea, o) && going(trip, o, d).going.some((p) => keen.includes(p)));
      return {
        date: d,
        here,
        maybe,
        missing: by('out'),
        unknown: by('unset'),
        clashes: clashes.map((c) => c.title),
        score: here.length * 10 + maybe.length * 4 - clashes.length * 12 - sameDay.length,
      };
    })
    .filter((f) => f.here.length + f.maybe.length > 0)
    .sort((a, b) => b.score - a.score || a.date.localeCompare(b.date))
    .slice(0, limit);
}

/** Pictures of an idea, first added first. */
export const photosOf = (trip: Trip, idea: string): Item<'photo'>[] => trip.photo.filter((p) => p.idea === idea);

/** What's wrong with doing this on that day, for whoever is choosing it. */
export function dayTrouble(trip: Trip, idea: Item<'idea'>, day: string) {
  const coming = (p: string) =>
    trip.rsvp.some((r) => r.idea === idea.id && r.person === p && r.value === 'going' && (!r.date || r.date === day));
  return {
    shut: !!idea.closed?.includes(weekday(day)),
    /** Keen, but not in town for it, unless they've said they're coming anyway. */
    away: votesFor(trip, idea.id).want.filter((p) => presentFor(trip, p, day, slotOf(idea)) === 'out' && !coming(p)),
  };
}

/** The same in words, for agents. */
export function dayWarnings(trip: Trip, idea: Item<'idea'>): string[] {
  if (!idea.date) return [];
  const { shut, away } = dayTrouble(trip, idea, idea.date);
  const who = trip.person.filter((p) => away.includes(p.id)).map((p) => p.name);
  return [
    ...(shut ? [`${idea.title} is shut on ${long(idea.date)}.`] : []),
    ...(who.length ? [`${who.join(', ')} wanted this but won't be in town for it on ${long(idea.date)}.`] : []),
  ];
}

// --- Beds and travel ---------------------------------------------------------

/** A stay with nobody named is for everyone. */
export const staysWith = (s: Item<'stay'>, person: string): boolean => !s.people?.length || s.people.includes(person);

/**
 * Nights someone is in town with nowhere to sleep. The night of the 12th needs
 * them here on the 12th and the 13th, so the day they leave doesn't count.
 */
export function bedlessNights(trip: Trip, person: string, from = ''): string[] {
  const here = (d: string) => presence(trip, person, d) === 'in';
  return calendarDays(trip).filter(
    (d) => d >= from && here(d) && here(addDays(d, 1)) && !trip.stay.some((s) => staysWith(s, person) && s.from <= d && d < s.to)
  );
}

/** The booking made from a suggested place, if there is one. */
export const bookingOf = (trip: Trip, idea: string): Item<'stay'> | undefined => trip.stay.find((s) => s.id === idea);

/** Everyone who wants to share a place, with the nights they still need. */
export const sharers = (trip: Trip, from = ''): { id: string; nights: string[] }[] =>
  trip.person.filter((p) => p.sharing).map((p) => ({ id: p.id, nights: bedlessNights(trip, p.id, from) }));

/** What a suggested place works out at, and who it wouldn't quite suit. */
export function stayFit(trip: Trip, idea: Item<'idea'>) {
  const { want, pass } = votesFor(trip, idea.id);
  const nights = idea.from && idea.to ? daysBetween(idea.from, idea.to) : 0;
  // Before everyone has voted, count on those sharing, or one early vote would
  // make a cheap place look dear.
  const likely = new Set([...want, ...trip.person.filter((p) => p.sharing && !pass.includes(p.id)).map((p) => p.id)]).size;
  const booked = bookingOf(trip, idea.id);
  const split = booked?.people?.length || Math.min(likely || Infinity, idea.sleeps ?? Infinity);
  const bed = { ...idea, kind: 'stay', name: idea.title, people: want } as unknown as Item<'stay'>;
  const housed = nights ? { ...trip, stay: [...trip.stay, bed] } : trip;
  return {
    nights,
    /** Yen a person a night, if this many share it. */
    each: idea.yen && nights && Number.isFinite(split) ? Math.ceil(idea.yen / nights / split) : 0,
    split,
    full: !!idea.sleeps && want.length > idea.sleeps,
    /** Keen people it still leaves without a bed some nights. */
    short: nights ? want.map((id) => ({ id, nights: bedlessNights(housed, id) })).filter((p) => p.nights.length > 0) : [],
  };
}

/** Which ways they haven't said how they're travelling, if it's still ahead. */
export function missingTravel(trip: Trip, person: string, today: string): ('arrive' | 'leave')[] {
  const here = calendarDays(trip).filter((d) => presence(trip, person, d) === 'in');
  if (!here.length) return [];
  const none = (way: string) => !trip.travel.some((t) => t.person === person && t.direction === way);
  return [
    ...(here[0] >= today && none('arrive') ? ['arrive' as const] : []),
    ...(here.at(-1)! >= today && none('leave') ? ['leave' as const] : []),
  ];
}

/**
 * Ideas still waiting for this person's vote. Not ones that have been and gone,
 * and saying "I'm in" to a plan is an answer, so don't ask for a vote as well.
 */
export const toVote = (trip: Trip, me: string, today: string): Item<'idea'>[] =>
  trip.idea.filter(
    (i) =>
      i.category !== 'event' &&
      !(i.date && lastDay(i)! < today) &&
      !(i.category === 'stay' && (bookingOf(trip, i.id) || (i.to && i.to <= today) || (hasSetDays(trip, me) && !bedlessNights(trip, me, today).length))) &&
      votesFor(trip, i.id).waiting.includes(me) &&
      !trip.rsvp.some((r) => r.idea === i.id && r.person === me && r.date === i.date)
  );

/**
 * The part of the log worth sending. A few people swiping adds dozens of votes,
 * which mustn't push out the news that dinner has moved. Newest first.
 */
export const recent = <T extends { kind: string }>(log: T[], keep = 80): T[] => {
  let other = 0;
  return log.filter((e, i) => (PAIRED.includes(e.kind as Kind) ? i < keep : other++ < keep));
};

export interface News {
  idea: Item<'idea'>;
  /** Comments from friends, oldest first. */
  comments: Item<'comment'>[];
  /** Friends newly keen on something this person hasn't ruled out. */
  keen: string[];
  /** The latest change to the plan itself, like "now Fri 5 Mar 19:00". */
  change?: string;
  /** When the newest of these happened. Marking it read means "up to here". */
  at: string;
}

/**
 * What friends have said and changed since this person last looked, gathered by
 * idea so nobody has to piece it together from a chat. Ideas they haven't voted
 * on turn up when swiping, so those only appear here for comments and changes.
 */
export function catchUp(
  trip: Trip,
  log: { at: string; by?: string; kind: Kind; id: string; detail?: string }[],
  me: string,
  since: (idea: string) => string
): News[] {
  const sorted = trip.person.find((p) => p.id === me)?.sharing === false;
  return trip.idea
    .filter((i) => !(sorted && i.category === 'stay'))
    .map((idea) => {
      const from = since(idea.id);
      const fresh = (x: { updatedAt: string; updatedBy?: string }) => x.updatedAt > from && x.updatedBy !== me;
      const mine = trip.vote.find((v) => v.idea === idea.id && v.person === me)?.value;
      const comments = trip.comment.filter((c) => c.idea === idea.id && c.person !== me && fresh(c));
      const votes = mine && mine !== 'pass'
        ? trip.vote.filter((v) => v.idea === idea.id && v.person !== me && v.value === 'want' && fresh(v))
        : [];
      const changes = log.filter((e) => e.kind === 'idea' && e.id === idea.id && e.detail && e.at > from && e.by !== me);
      const newest = changes.reduce<(typeof changes)[number] | undefined>((a, b) => (a && a.at >= b.at ? a : b), undefined);
      const live = new Set(trip.person.map((p) => p.id));
      const at = [...comments.map((c) => c.updatedAt), ...votes.map((v) => v.updatedAt), ...(newest ? [newest.at] : [])].sort().at(-1) ?? '';
      return { idea, comments, keen: votes.map((v) => v.person).filter((p) => live.has(p)), change: newest?.detail, at };
    })
    .filter((n) => n.comments.length + n.keen.length > 0 || n.change)
    .sort((a, b) => b.at.localeCompare(a.at));
}

/** Undated ideas this person and at least one friend are keen on, best first. */
export const matches = (trip: Trip, me: string): Item<'idea'>[] =>
  trip.idea
    .filter((i) => {
      const { want } = votesFor(trip, i.id);
      return !i.date && i.category !== 'stay' && want.includes(me) && want.length > 1;
    })
    .sort((a, b) => score(trip, b.id) - score(trip, a.id));

const cap = (t: string): string => t.charAt(0).toUpperCase() + t.slice(1);

/** "Shinjuku, Tokyo" and "shinjuku" are one area. */
const areaKey = (area?: string): string => (area ?? '').split(',')[0].normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();

/** Ideas by part of town, in the order given. Those without one come last. */
export function byArea(ideas: Item<'idea'>[]): { area: string; ideas: Item<'idea'>[] }[] {
  const groups = new Map<string, { area: string; ideas: Item<'idea'>[] }>();
  for (const i of ideas) {
    const key = areaKey(i.area);
    if (!groups.has(key)) groups.set(key, { area: key && cap(i.area!.split(',')[0].trim()), ideas: [] });
    groups.get(key)!.ideas.push(i);
  }
  return [...groups.values()].sort((a, b) => Number(!a.area) - Number(!b.area));
}

/** What else is on the list in the same part of town, best first. */
export const nearby = (trip: Trip, idea: Item<'idea'>): Item<'idea'>[] =>
  !areaKey(idea.area)
    ? []
    : trip.idea
        .filter((o) => o.id !== idea.id && o.category !== 'stay' && areaKey(o.area) === areaKey(idea.area))
        .sort((a, b) => score(trip, b.id) - score(trip, a.id));

// --- Money -------------------------------------------------------------------

/** Positive = owed money, negative = owes it. Always sums to zero. */
export function balances(trip: Trip): Map<string, number> {
  const net = new Map(trip.person.map((p) => [p.id, 0]));
  const add = (p: string, n: number) => net.set(p, (net.get(p) ?? 0) + n);
  for (const e of trip.expense) {
    if (e.amounts) {
      add(e.paidBy, e.yen);
      for (const [p, n] of Object.entries(e.amounts)) add(p, -n);
      continue;
    }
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
  /** Where to go: a page's address, `vote`, or `plan/<idea>` to open one. */
  to: string;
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
  const ahead = trip.idea.filter((i) => !i.date || lastDay(i)! >= today);
  for (const i of ahead) {
    // With no deadline, the plan's own day is one.
    const due = i.bookBy ?? i.date;
    if (!i.needsBooking || i.bookedBy || !due || due > soon) continue;
    if (i.booker && i.booker !== me) continue;
    const by = i.bookBy ? (i.bookBy < today ? `by ${short(i.bookBy)}, which has passed` : `by ${short(i.bookBy)}`) : `for ${short(i.date!)}`;
    out.push({
      key: `book-${i.id}`,
      text: i.booker ? `Book ${i.title} ${by}` : `${i.title} needs booking ${by}, and nobody's on it`,
      to: `${i.date ? 'plan' : 'ideas'}/${i.id}`,
      urgent: true,
    });
  }
  // Somebody who says they're sorted is, even if they haven't said where.
  const nights = trip.person.find((p) => p.id === me)?.sharing === false ? [] : bedlessNights(trip, me, today);
  if (nights.length) {
    out.push({
      key: 'bed',
      text: `Nowhere to stay for ${n(nights.length, 'night', 'nights')}: ${runs(nights)}`,
      to: 'stays',
      urgent: nights[0] <= soon,
    });
  }
  const ways = missingTravel(trip, me, today);
  if (ways.length) {
    out.push({
      key: 'travel',
      text: ways.length === 2 ? "Add how you're getting here and home" : ways[0] === 'arrive' ? "Add how you're getting here" : "Add how you're getting home",
      to: 'info',
    });
  }
  const votes = toVote(trip, me, today).filter((i) => i.category !== 'stay');
  if (votes.length) out.push({ key: 'vote', text: `Vote on ${n(votes.length, 'idea', 'ideas')}`, to: 'vote' });
  const beds = toVote(trip, me, today).length - votes.length;
  if (beds) out.push({ key: 'vote-stay', text: `Vote on ${n(beds, 'place', 'places')} to stay`, to: 'stays' });
  const unsure = ahead
    .filter((i) => i.date && i.category !== 'event' && going(trip, i).unsure.includes(me) && !votes.includes(i))
    .sort((a, b) => a.date!.localeCompare(b.date!));
  for (const i of unsure.slice(0, 3)) {
    out.push({ key: `rsvp-${i.id}`, text: `Are you coming to ${i.title}, ${long(i.date!)}?`, to: `plan/${i.id}`, urgent: i.date! <= addDays(today, 2) });
  }
  if (unsure.length > 3) out.push({ key: 'rsvp', text: `${n(unsure.length - 3, 'more plan', 'more plans')} to answer`, to: 'plan' });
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
