/**
 * Everything the group can store, one zod schema per kind.
 *
 * The site, the API and the CLI all go through these. Each item is stored on
 * its own, so two people editing different things can never overwrite each
 * other. That is also why votes, RSVPs and ticks are items of their own rather
 * than lists on the thing they belong to.
 */
import { z } from 'astro/zod';

/** Dates are plain YYYY-MM-DD strings, always meaning the day in Japan. */
const realDay = z
  .string()
  .regex(/^20\d{2}-\d{2}-\d{2}$/, 'use YYYY-MM-DD')
  .refine((s) => {
    const d = new Date(`${s}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
  }, 'not a real date');
const date = realDay
  .refine((s) => s >= '2027-01-01' && s <= '2027-12-31', 'must be in 2027');
/** For to-do and booking deadlines, which can fall before the trip year. */
const deadline = realDay;
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'use 24h HH:MM');
const id = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/, 'not a valid id');
const text = (max: number) => z.string().trim().min(1).max(max);
/** http(s) only: these become hrefs, and `javascript:` is a valid URL. */
const link = z
  .string()
  .trim()
  .max(1000)
  .url()
  .refine((s) => /^https?:\/\//i.test(s), 'must start with http:// or https://');

export const CATEGORIES = [
  { key: 'food', label: 'Restaurants', glyph: '🍜' },
  { key: 'drinks', label: 'Drinks', glyph: '🍶' },
  { key: 'coffee', label: 'Coffee', glyph: '☕️' },
  { key: 'shrine', label: 'Shrines & temples', glyph: '⛩️' },
  { key: 'sight', label: 'Sights', glyph: '🗼' },
  { key: 'activity', label: 'Things to do', glyph: '🎟️' },
  { key: 'daytrip', label: 'Day trips', glyph: '🚄' },
  { key: 'shop', label: 'Shops', glyph: '🛍️' },
  { key: 'stay', label: 'Places to stay', glyph: '🏠' },
  { key: 'event', label: 'IslandDAO & events', glyph: '🏝️' },
] as const;
export type Category = (typeof CATEGORIES)[number]['key'];

export const SLOTS = [
  { key: 'morning', label: 'Morning', from: '05:00' },
  { key: 'afternoon', label: 'Afternoon', from: '12:00' },
  { key: 'evening', label: 'Evening', from: '17:00' },
  { key: 'late', label: 'Late', from: '22:00' },
] as const;
export type Slot = (typeof SLOTS)[number]['key'];

const keys = <T extends readonly { key: string }[]>(list: T) =>
  list.map((x) => x.key) as [T[number]['key'], ...T[number]['key'][]];

const person = z.object({
  name: text(40),
  /** Index into LINES — the person's colour everywhere on the site. */
  line: z.number().int().min(0).max(8),
  /** Allergies, diet, anything the group should know before booking. */
  needs: text(300).optional(),
  /** Wants to share an Airbnb with whoever else does. false = sorted already. */
  sharing: z.boolean().optional(),
});

/** id = person id. One entry per day they've answered for. */
const days = z.object({
  days: z
    .record(date, z.enum(['in', 'maybe', 'out']))
    .refine((r) => Object.keys(r).length <= 366, 'too many days'),
});

const travel = z.object({
  person: id,
  direction: z.enum(['arrive', 'leave']),
  date,
  time: time.optional(),
  /** "ANA 7 · SFO → Haneda" */
  text: text(200),
});

const stay = z
  .object({
    name: text(120),
    area: text(120).optional(),
    from: date,
    /** Checkout day. */
    to: date,
    people: z.array(id).max(20).optional(),
    link: link.optional(),
    notes: text(1000).optional(),
  })
  .refine((s) => s.to > s.from, { message: 'checkout must be after check-in', path: ['to'] });

const idea = z
  .object({
  title: text(120),
  category: z.enum(keys(CATEGORIES)),
  area: text(80).optional(),
  link: link.optional(),
  notes: text(1000).optional(),
  /** Rough cost per person, 1 cheap – 4 splurge. */
  cost: z.number().int().min(1).max(4).optional(),
  slot: z.enum(keys(SLOTS)).optional(),
  /** Weekdays it's shut, 0 = Sunday. */
  closed: z.array(z.number().int().min(0).max(6)).max(6).optional(),
  /** Needs booking, and by when if anyone knows. */
  needsBooking: z.boolean().optional(),
  bookBy: deadline.optional(),
  /** A date puts it on the calendar; `until` keeps it there every day to then. */
  date: date.optional(),
  until: date.optional(),
  time: time.optional(),
  /** Who said they'd do the booking. */
  booker: id.optional(),
  /** Who booked it. Set = it's a real reservation. */
  bookedBy: id.optional(),
  bookingNote: text(300).optional(),
  /**
   * Only for `stay`, somewhere we might book: check-in, checkout, what the
   * whole place costs for all of it, and how many it sleeps. Booking it makes
   * a `stay` item with the same id, which is what beds are counted from.
   */
  from: date.optional(),
  to: date.optional(),
  yen: z.number().int().min(1).max(10_000_000).optional(),
  sleeps: z.number().int().min(1).max(30).optional(),
})
  .superRefine((i, ctx) => {
    const no = (field: string, message: string) => ctx.addIssue({ code: 'custom', message, path: [field] });
    if (i.until && !(i.date && i.until >= i.date)) no('until', 'must be on or after the start date');
    if (i.from && i.to && i.to <= i.from) no('to', 'checkout must be after check-in');
    if (i.category === 'stay' && i.date) no('date', "a place to stay has from and to, not a day on the calendar");
  });

/** id = `<idea>.<person>` */
const vote = z.object({ idea: id, person: id, value: z.enum(['want', 'maybe', 'pass']) });
/**
 * id = `<idea>.<person>`. Overrides the vote once something has a date. `date`
 * is the day they were answering about: if the plan moves, the answer lapses.
 */
const rsvp = z.object({ idea: id, person: id, value: z.enum(['going', 'out']), date: date.optional() });
const comment = z.object({ idea: id, person: id, text: text(500) });

const expense = z
  .object({
  title: text(120),
  /** Whole yen. */
  yen: z.number().int().min(1).max(10_000_000),
  paidBy: id,
  /** Who it was for. Shared equally, unless `amounts` says otherwise. */
  split: z.array(id).min(1).max(20),
  /** Exact yen per person, adding up to the total. */
  amounts: z.record(id, z.number().int().min(0)).optional(),
  date: date.optional(),
  /** True for one person paying another back, not a purchase. */
  settle: z.boolean().optional(),
})
  .refine(
    (e) =>
      !e.amounts ||
      (Object.keys(e.amounts).length === new Set(e.split).size &&
        e.split.every((p) => Object.hasOwn(e.amounts!, p)) &&
        Object.values(e.amounts).reduce((a, b) => a + b, 0) === e.yen),
    { message: 'must cover the same people as the split and add up to the total', path: ['amounts'] }
  );

const todo = z.object({
  title: text(200),
  notes: text(500).optional(),
  due: deadline.optional(),
  /** Whose job. `each` = everyone does their own; missing = up for grabs. */
  who: z.union([z.literal('each'), id]).optional(),
});
/** id = `<todo>.<person>` for "each" to-dos, `<todo>.all` otherwise. */
const tick = z.object({ todo: id, person: id });

const note = z.object({ title: text(120), text: text(4000).optional(), link: link.optional() });

/**
 * A picture of an idea. id = `<idea>.<anything>`. One item each, so two people
 * adding pictures at once can't lose one. `src` goes into an <img>: an https
 * address, or one uploaded here. `link` is the page it came from.
 */
const photo = z.object({
  idea: id,
  src: z.string().trim().max(1000).refine((s) => /^\/api\/photo\/[a-f0-9]{18}$/.test(s) || (/^https:\/\//i.test(s) && URL.canParse(s)), 'must be an https:// address of a picture'),
  link: link.optional(),
});

export const SCHEMAS = {
  person, days, travel, stay, idea, vote, rsvp, comment, expense, todo, tick, note, photo,
} as const;
export type Kind = keyof typeof SCHEMAS;
export const KINDS = Object.keys(SCHEMAS) as Kind[];
export const isKind = (k: string): k is Kind => Object.hasOwn(SCHEMAS, k);

export type DataOf<K extends Kind> = z.infer<(typeof SCHEMAS)[K]>;

export interface Meta {
  id: string;
  createdAt: string;
  updatedAt: string;
  /** Person id, when the writer said who they are. */
  createdBy?: string;
  updatedBy?: string;
  deletedAt?: string;
}
export type Item<K extends Kind = Kind> = { [P in K]: { kind: P } & Meta & DataOf<P> }[K];

/** Ids are plain slugs, except "belongs to" kinds, which join two with a dot. */
export const PAIRED: Kind[] = ['vote', 'rsvp', 'tick', 'photo'];
export function isValidId(kind: Kind, value: string): boolean {
  const slug = '[a-z0-9][a-z0-9-]{0,63}';
  return new RegExp(PAIRED.includes(kind) ? `^${slug}\\.${slug}$` : `^${slug}$`).test(value);
}

/** The id a paired item must have, so there's only ever one per person. */
export function pairedId(kind: Kind, data: Record<string, unknown>): string | null {
  if (kind === 'vote' || kind === 'rsvp') return `${data.idea}.${data.person}`;
  return null;
}

/**
 * Metro-style line colours, one per person. Dark enough that the letter badge
 * and a thick stroke both read on a pale background.
 */
export const LINES = [
  { name: 'Ginza', color: '#f08300' },
  { name: 'Hanzomon', color: '#8b6fc9' },
  { name: 'Chiyoda', color: '#00954a' },
  { name: 'Marunouchi', color: '#e0252b' },
  { name: 'Tozai', color: '#0092bd' },
  { name: 'Fukutoshin', color: '#96592d' },
  { name: 'Namboku', color: '#00a497' },
  { name: 'Asakusa', color: '#e0558a' },
  { name: 'Mita', color: '#0067b0' },
] as const;
