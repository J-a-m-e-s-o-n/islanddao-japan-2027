/** Reading and changing items. The only code that writes to the store. */
import { isKind, isValidId, pairedId, SCHEMAS, type Item, type Kind } from '../lib/schema.ts';
import type { LogEntry, Store } from './store.ts';

export class Refused extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const MAX_ITEMS = 5000;

/** What a person sees in the activity list. */
function label(i: Record<string, any>): string {
  const s = i.title ?? i.name ?? i.text ?? i.value ?? '';
  return String(s).slice(0, 80);
}

/** The other items this one can't exist without. */
function needs(kind: Kind, d: Record<string, any>, id: string): string[] {
  const out: string[] = [];
  if (d.idea) out.push(`idea:${d.idea}`);
  if (d.todo) out.push(`todo:${d.todo}`);
  if (kind === 'days') out.push(`person:${id}`);
  const people = [
    d.person, d.paidBy, d.bookedBy,
    kind === 'todo' && d.who !== 'each' ? d.who : null,
    ...(d.split ?? []),
    ...(d.people ?? []),
  ];
  for (const p of people) if (p) out.push(`person:${p}`);
  return out;
}

export async function readAll(store: Store): Promise<Item[]> {
  return [...(await store.all()).values()].map((raw) => JSON.parse(raw) as Item);
}

export async function save(
  store: Store,
  kindIn: string,
  id: string,
  change: Record<string, unknown>,
  by: string | undefined,
  restore = false
): Promise<Item> {
  if (!isKind(kindIn)) throw new Refused(404, `There's no "${kindIn}". Kinds: ${Object.keys(SCHEMAS).join(', ')}.`);
  const kind: Kind = kindIn;
  if (!isValidId(kind, id)) throw new Refused(400, `"${id}" is not a valid ${kind} id.`);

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
      throw new Refused(410, 'Someone deleted this. Restore it from the activity list first.');
    }
    if (!cur && restore) throw new Refused(404, 'Nothing to restore.');
    if (!cur && all.size >= MAX_ITEMS) throw new Refused(400, 'The trip is full.');

    const data: Record<string, unknown> = {};
    for (const k of Object.keys(shape)) {
      const v = Object.hasOwn(change, k) ? change[k] : cur?.[k];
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
    if ((mustBe && mustBe !== id) || !tickOk) throw new Refused(400, `That ${kind} belongs under a different id.`);

    const before = new Set(cur ? needs(kind, cur, id) : []);
    for (const ref of needs(kind, valid, id)) {
      const target = all.get(ref);
      // An old expense may name someone since removed; only new links are checked.
      if (before.has(ref) && target) continue;
      if (!target || JSON.parse(target).deletedAt) throw new Refused(400, `${ref.replace(':', ' ')} doesn't exist.`);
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
}
