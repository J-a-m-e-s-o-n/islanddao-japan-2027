/** Reading and changing items. The only code that writes to the store. */
import { isKind, isValidId, pairedId, SCHEMAS, type Item, type Kind } from '../lib/schema.ts';
import { long } from '../lib/dates.ts';
import { mergeDays, type DayChange } from '../lib/trip.ts';
import type { LogEntry, Store } from './store.ts';

export class Refused extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const MAX_ITEMS = 5000;

/** Drops broken characters and control codes, which can crash a page later. */
function clean(v: unknown): unknown {
  // eslint-disable-next-line no-control-regex
  if (typeof v === 'string') return v.toWellFormed().replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '');
  if (Array.isArray(v)) return v.map(clean);
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, clean(x)]));
  return v;
}

/** What a person sees in the activity list. */
function label(i: Record<string, any>): string {
  const s = i.title ?? i.name ?? i.text ?? i.value ?? '';
  // By character, not code unit: half an emoji is unreadable to the database.
  return [...String(s)].slice(0, 80).join('');
}

/** The part of a change worth telling people about. */
function detail(kind: Kind, cur: Record<string, any>, next: Record<string, any>): string | undefined {
  if (kind !== 'idea') return undefined;
  if (cur.date !== next.date || cur.time !== next.time) {
    return next.date ? `now ${long(next.date)}${next.time ? ` ${next.time}` : ''}` : 'taken off the calendar';
  }
  if (cur.bookedBy !== next.bookedBy) return next.bookedBy ? 'booked' : 'no longer booked';
  return undefined;
}

/** The other items this one can't exist without. */
function needs(kind: Kind, d: Record<string, any>, id: string): string[] {
  const out: string[] = [];
  if (d.idea) out.push(`idea:${d.idea}`);
  if (d.todo) out.push(`todo:${d.todo}`);
  if (kind === 'days') out.push(`person:${id}`);
  const people = [
    d.person, d.paidBy, d.bookedBy, d.booker,
    kind === 'todo' && d.who !== 'each' ? d.who : null,
    ...(d.split ?? []),
    ...(d.people ?? []),
    ...Object.keys(d.amounts ?? {}),
  ];
  for (const p of people) if (p) out.push(`person:${p}`);
  return out;
}

/** Two names are one person if only capitals, spaces or accents' typing differ. */
export const sameName = (s: unknown): string => String(s ?? '').normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();

/**
 * What makes two items the same thing entered twice. Agents often add what's
 * already there, and two people with one name can't be told apart.
 */
function sameness(kind: Kind, d: Record<string, any>): string | null {
  const parts: Partial<Record<Kind, unknown[]>> = {
    person: [d.name],
    stay: [d.name, d.from, d.to],
    travel: [d.person, d.direction, d.date, d.time],
    idea: [d.title, d.date],
  };
  const p = parts[kind];
  return p ? JSON.stringify(p.map(sameName)) : null;
}

export async function readAll(store: Store): Promise<Item[]> {
  return [...(await store.all()).values()].map((raw) => JSON.parse(raw) as Item);
}

export async function save(
  store: Store,
  kindIn: string,
  id: string,
  changeIn: Record<string, unknown>,
  by: string | undefined,
  restore = false
): Promise<Item> {
  if (!isKind(kindIn)) throw new Refused(404, `There's no "${kindIn}". Kinds: ${Object.keys(SCHEMAS).join(', ')}.`);
  const kind: Kind = kindIn;
  if (!isValidId(kind, id)) throw new Refused(400, `"${id}" is not a valid ${kind} id.`);

  const change = clean(changeIn) as Record<string, unknown>;
  const schema = SCHEMAS[kind];
  const shape = 'shape' in schema ? schema.shape : schema.innerType().shape;
  const unknown = Object.keys(change).filter((k) => !Object.hasOwn(shape, k));
  if (unknown.length) {
    throw new Refused(400, `${kind} has no field ${unknown.map((k) => `"${k}"`).join(', ')}. Fields: ${Object.keys(shape).join(', ')}.`);
  }

  const key = `${kind}:${id}`;
  // Someone may save the same item in between; merge onto theirs and retry.
  for (let attempt = 0; attempt < 6; attempt++) {
    const all = await store.all();
    const raw = all.get(key) ?? null;
    const cur = raw ? (JSON.parse(raw) as Record<string, any>) : null;
    // Votes, ticks and the like just switch on and off. Anything else that was
    // deleted stays deleted until someone restores it on purpose.
    const toggles = kind === 'vote' || kind === 'rsvp' || kind === 'tick' || kind === 'days';
    if (cur?.deletedAt && !restore && !toggles) {
      throw new Refused(410, 'Someone deleted this. Restore it from Info → Deleted first.');
    }
    if (!cur && restore) throw new Refused(404, 'Nothing to restore.');
    if (!cur && all.size >= MAX_ITEMS) throw new Refused(400, 'The trip is full.');

    const data: Record<string, unknown> = {};
    for (const k of Object.keys(shape)) {
      let v = Object.hasOwn(change, k) ? change[k] : cur?.[k];
      // Days merge one by one, so two devices can't wipe each other's.
      if (kind === 'days' && k === 'days' && v && typeof v === 'object') v = mergeDays(cur?.days, v as DayChange);
      // null clears a field.
      if (v !== undefined && v !== null) data[k] = v;
    }
    const parsed = schema.safeParse(data);
    if (!parsed.success) {
      throw new Refused(400, parsed.error.issues.map((i) => `${i.path.join('.') || kind}: ${i.message}`).join('; '));
    }
    const valid = parsed.data as Record<string, any>;

    const mustBe = pairedId(kind, valid);
    const tickOk = kind !== 'tick' || id === `${valid.todo}.${valid.person}` || id === `${valid.todo}.all`;
    if ((mustBe && mustBe !== id) || !tickOk || (kind === 'photo' && !id.startsWith(`${valid.idea}.`))) throw new Refused(400, `That ${kind} belongs under a different id.`);

    const before = new Set(cur ? needs(kind, cur, id) : []);
    for (const ref of needs(kind, valid, id)) {
      const target = all.get(ref);
      // Money still has to be settled with someone who's left, and old items
      // may name them. Only other new links need the person to be on the trip.
      if (target && (before.has(ref) || kind === 'expense')) continue;
      if (!target || JSON.parse(target).deletedAt) throw new Refused(400, `${ref.replace(':', ' ')} doesn't exist.`);
    }

    // Only for new things and new names: an old pair must stay editable.
    const same = sameness(kind, valid);
    if (same && (!cur || (kind === 'person' && same !== sameness(kind, cur)))) {
      for (const r of all.values()) {
        const other = JSON.parse(r);
        if (other.kind !== kind || other.id === id || other.deletedAt || sameness(kind, other) !== same) continue;
        throw new Refused(409, kind === 'person'
          ? `${other.name} is already on the trip (id ${other.id}). If that's somebody else, add an initial.`
          : `${label(other)} is already there (id ${other.id}). Change that one instead.`);
      }
    }

    const now = new Date().toISOString();
    const next = {
      kind, id, ...valid,
      createdAt: cur?.createdAt ?? now,
      createdBy: cur ? cur.createdBy : by,
      updatedAt: now,
      updatedBy: by,
    };
    const entry: LogEntry = {
      at: now, by, kind, id, label: label(next),
      detail: cur && !restore ? detail(kind, cur, next) : undefined,
      action: restore ? 'restored' : cur && !cur.deletedAt ? 'changed' : 'added',
    };
    if (await store.cas(key, raw, JSON.stringify(next), entry)) return next as unknown as Item;
  }
  throw new Refused(409, 'Too many people changed this at once. Try again.');
}

/** Hides an item. It can be restored. */
export async function remove(store: Store, kind: string, id: string, by?: string): Promise<void> {
  if (!isKind(kind)) throw new Refused(404, `There's no "${kind}".`);
  const key = `${kind}:${id}`;
  for (let attempt = 0; attempt < 6; attempt++) {
    const raw = (await store.all()).get(key);
    if (!raw) throw new Refused(404, 'Already gone.');
    const cur = JSON.parse(raw);
    if (cur.deletedAt) return;
    const now = new Date().toISOString();
    const next = JSON.stringify({ ...cur, deletedAt: now, updatedAt: now, updatedBy: by });
    if (await store.cas(key, raw, next, { at: now, by, action: 'deleted', kind, id, label: label(cur) })) return;
  }
  throw new Refused(409, 'Too many people changed this at once. Try again.');
}

/** Removes a deleted item for good, with its votes, comments and log lines. */
export async function erase(store: Store, kind: string, id: string): Promise<void> {
  const all = await store.all();
  const key = `${kind}:${id}`;
  const raw = all.get(key);
  if (!raw) throw new Refused(404, 'Already gone.');
  if (!JSON.parse(raw).deletedAt) throw new Refused(400, 'Delete it first, then erase it.');
  if (kind === 'person') throw new Refused(400, "People can be removed but not erased, or old expenses wouldn't add up.");
  const children = [...all].filter(([, r]) => {
    const i = JSON.parse(r);
    return (kind === 'idea' && i.idea === id) || (kind === 'todo' && i.todo === id);
  });
  await store.erase([key, ...children.map(([k]) => k)]);
  // Uploaded pictures go too: "for good" has to mean it.
  const pictures = [raw, ...children.map(([, r]) => r)]
    .map((r) => /^\/api\/photo\/(\w+)$/.exec(JSON.parse(r).src ?? '')?.[1])
    .filter((p) => p !== undefined);
  if (pictures.length) await store.dropPhotos(pictures);
}
