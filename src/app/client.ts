/** The page's copy of the trip: loads it, keeps it fresh, sends changes. */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { DataOf, Item, Kind } from '../lib/schema.ts';
import { mergeDays, toTrip, type DayChange } from '../lib/trip.ts';

export interface LogEntry {
  at: string;
  by?: string;
  action: 'added' | 'changed' | 'deleted' | 'restored';
  kind: Kind;
  id: string;
  label: string;
  detail?: string;
}
interface Snapshot {
  rev: number;
  /** Whose account this is. */
  me: string;
  items: Item[];
  log: LogEntry[];
  feed: string;
  /** Who has an account. The rest were added by a friend. */
  accounts: string[];
  /** Lets this person's agent in. Not kept on the device. */
  key: string;
  /** Making an account takes the group code. */
  invite?: boolean;
}
export interface Toast {
  text: string;
  bad?: boolean;
  undo?: () => void;
  /** What the button says, if it isn't Undo. */
  action?: string;
}

const CACHE = 'islanddao-trip-cache-v1';
const OUT = 'islanddao-trip-signed-out';
const POLL_MS = 12_000;

const stored = {
  get: (k: string) => {
    try { return localStorage.getItem(k); } catch { return null; }
  },
  set: (k: string, v: string | null) => {
    try { v === null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch { /* private mode */ }
  },
};

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export async function api<T>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      headers: {
        'x-trip': '1',
        ...(method === 'GET' ? {} : { 'content-type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      // Underground, a request can hang for minutes instead of failing.
      signal: AbortSignal.timeout(method === 'GET' ? 10_000 : 15_000),
    });
  } catch {
    throw new ApiError(0, "Couldn't reach the server.");
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(res.status, data?.error ?? `The server answered ${res.status}.`);
  // Cut off part-way: treat it like no answer, not like an empty one.
  if (!data) throw new ApiError(0, "Couldn't reach the server.");
  return data as T;
}

/** Stores a picture and answers with its address here. */
export async function upload(picture: Blob): Promise<string> {
  let res: Response;
  try {
    res = await fetch('/api/photo', { method: 'POST', headers: { 'x-trip': '1', 'content-type': picture.type }, body: picture, signal: AbortSignal.timeout(45_000) });
  } catch {
    throw new ApiError(0, "Couldn't reach the server.");
  }
  const data = await res.json().catch(() => null);
  if (!res.ok || !data?.src) throw new ApiError(res.status, data?.error ?? `The server answered ${res.status}.`);
  return data.src;
}

/** Readable ids, so an agent looking at the raw data can follow it. */
export function newId(title = ''): string {
  const slug = title.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32);
  const tail = Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) => (b % 36).toString(36)).join('');
  return slug ? `${slug.replace(/-+$/, '')}-${tail}` : `x${tail}`;
}

/** What a change may contain: any field of the kind, or null to clear it. */
export type Change<K extends Kind> = K extends 'days' ? { days: DayChange } : { [F in keyof DataOf<K>]?: DataOf<K>[F] | null };

const same = (a: unknown, b: unknown): boolean => {
  const flat = (v: unknown): unknown =>
    Array.isArray(v) ? [...v].sort() : v && typeof v === 'object' ? Object.entries(v).sort(([x], [y]) => x.localeCompare(y)) : (v ?? null);
  return JSON.stringify(flat(a)) === JSON.stringify(flat(b));
};

/**
 * What a form actually changed, compared with the item as it was when the form
 * opened. Sending every field would put back whatever friends edited meanwhile.
 */
export function changed<T extends object>(before: object | null | undefined, now: T): Partial<T> {
  if (!before) return now;
  return Object.fromEntries(
    Object.entries(now).filter(([k, v]) => !same(v, (before as Record<string, unknown>)[k]))
  ) as Partial<T>;
}

/** A short, stable id for a given meaning, so doing it twice is doing it once. */
export function idFor(prefix: string, ...parts: (string | number)[]): string {
  let h = 0x811c9dc5;
  for (const c of parts.join('|')) h = Math.imul(h ^ c.charCodeAt(0), 0x01000193) >>> 0;
  return `${prefix}-${h.toString(36)}`;
}

export type Phase = 'loading' | 'locked' | 'ready' | 'broken';

export function useTripData() {
  const [snap, setSnap] = useState<Snapshot | null>(null);
  const [phase, setPhase] = useState<Phase>('loading');
  const [problem, setProblem] = useState('');
  const [offline, setOffline] = useState(false);
  const [toast, setToast] = useState<Toast | null>(null);

  const snapRef = useRef(snap);
  snapRef.current = snap;
  /** Writes in flight, and a counter that moves on every local change. */
  const writing = useRef(0);
  const edits = useRef(0);
  /** The screen may be wrong, so fetch everything whatever the revision says. */
  const distrust = useRef(false);
  /** Changes go out one at a time, in order: a vote can't beat its idea. */
  const line = useRef<Promise<unknown>>(Promise.resolve());
  /** The newest change to each item, so an older answer can't undo it. */
  const latest = useRef(new Map<string, Promise<unknown>>());
  /** Moves on at sign-out, so answers still on their way are ignored. */
  const session = useRef(0);
  /** What the server last had, for items with a change on its way. */
  const confirmed = useRef(new Map<string, Item | undefined>());
  /** The server stopped answering, so what's queued behind is given up at once. */
  const gone = useRef(false);
  const offlineRef = useRef(offline);
  offlineRef.current = offline;

  const lock = useCallback(() => {
    session.current++;
    snapRef.current = null;
    stored.set(CACHE, null);
    setSnap(null);
    setPhase('locked');
  }, []);

  const refresh = useCallback(async () => {
    const at = edits.current;
    const mine = session.current;
    try {
      // Signed out while offline: finish the job before anything else.
      if (stored.get(OUT)) {
        await api('DELETE', '/api/session', {});
        stored.set(OUT, null);
        return lock();
      }
      const rev = distrust.current ? undefined : snapRef.current?.rev;
      const next = await api<Partial<Snapshot> & { rev: number }>('GET', `/api/trip${rev === undefined ? '' : `?rev=${rev}`}`);
      if (mine !== session.current) return;
      setOffline(false);
      setPhase('ready');
      // Anything changed here since we asked is newer than this answer.
      if (!next.items || at !== edits.current || writing.current > 0) return;
      distrust.current = false;
      setSnap(next as Snapshot);
      stored.set(CACHE, JSON.stringify({ ...next, key: '' }));
    } catch (e) {
      if (mine !== session.current) return;
      const err = e as ApiError;
      if (err.status === 401 || stored.get(OUT)) return lock();
      if (snapRef.current && err.status !== 503) return setOffline(true);
      setProblem(err.message);
      setPhase('broken');
    }
  }, [lock]);

  useEffect(() => {
    // Show the last copy straight away and update it when the server answers,
    // so a weak signal never means staring at a loading message.
    try {
      const cached = JSON.parse(stored.get(CACHE) ?? 'null') as Snapshot | null;
      // One from before there were accounts doesn't say whose it is.
      if (cached?.items && cached.me) {
        snapRef.current = cached;
        distrust.current = true;
        setSnap(cached);
        setPhase('ready');
      }
    } catch { /* unreadable copy: wait for the server */ }
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (phase !== 'ready') return;
    const tick = () => document.visibilityState === 'visible' && void refresh();
    const timer = setInterval(tick, POLL_MS);
    document.addEventListener('visibilitychange', tick);
    addEventListener('online', tick);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', tick);
      removeEventListener('online', tick);
    };
  }, [phase, refresh]);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), toast.undo || toast.bad ? 8000 : 3500);
    return () => clearTimeout(timer);
  }, [toast]);

  const patch = (key: string, fn: (cur: Item | undefined) => Item | undefined) =>
    setSnap((s) => {
      if (!s) return s;
      const i = s.items.findIndex((x) => `${x.kind}:${x.id}` === key);
      const next = fn(s.items[i]);
      const items = s.items.slice();
      if (next && i >= 0) items[i] = next;
      else if (next) items.push(next);
      else if (i >= 0) items.splice(i, 1);
      return { ...s, items };
    });

  /** Show it now, send it, and put things right if the server says no. */
  const send = useCallback(
    async (key: string, optimistic: (cur?: Item) => Item | undefined, call: () => Promise<Item | null>): Promise<boolean> => {
      if (offlineRef.current) {
        setToast({ bad: true, text: "You're offline, so that wasn't saved." });
        void refresh();
        return false;
      }
      edits.current++;
      writing.current++;
      if (!confirmed.current.has(key)) {
        confirmed.current.set(key, snapRef.current?.items.find((i) => `${i.kind}:${i.id}` === key));
      }
      patch(key, optimistic);
      const run = line.current.catch(() => {}).then(async () => {
        // Otherwise ten quick swipes each wait out their own timeout.
        if (gone.current) throw new ApiError(0, "Couldn't reach the server.");
        try {
          return await call();
        } catch (e) {
          if ((e as ApiError).status === 0) gone.current = true;
          throw e;
        }
      });
      line.current = run;
      latest.current.set(key, run);
      let ok = true;
      try {
        const saved = await run;
        if (saved) confirmed.current.set(key, saved);
        else distrust.current = true;
        // A later change to the same item is already on screen; leave it.
        if (saved && latest.current.get(key) === run) patch(key, () => saved);
      } catch (e) {
        ok = false;
        distrust.current = true;
        const err = e as ApiError;
        if (err.status === 401) lock();
        // Put back what the server had, now, even if we can't reach it.
        if (latest.current.get(key) === run) patch(key, () => confirmed.current.get(key));
        setToast({ bad: true, text: err.status === 0 ? "Couldn't reach the server, so that may not have saved." : `Not saved. ${err.message}` });
      }
      writing.current--;
      if (writing.current === 0) {
        gone.current = false;
        latest.current.clear();
        confirmed.current.clear();
        setTimeout(refresh, 0);
      }
      return ok;
    },
    [lock, refresh]
  );

  const put = useCallback(
    <K extends Kind>(kind: K, id: string, change: Change<K>): Promise<boolean> => {
      if (Object.keys(change).length === 0) return Promise.resolve(true);
      const now = new Date().toISOString();
      return send(
        `${kind}:${id}`,
        (cur) => {
          const next: Record<string, unknown> = {
            createdAt: now, createdBy: snapRef.current?.me, ...cur, ...change,
            ...(kind === 'days' ? { days: mergeDays((cur as Item<'days'> | undefined)?.days, (change as Change<'days'>).days) } : {}),
            kind, id, updatedAt: now, deletedAt: undefined,
          };
          for (const k of Object.keys(next)) if (next[k] === null || next[k] === undefined) delete next[k];
          return next as unknown as Item;
        },
        async () => (await api<{ item: Item }>('PUT', `/api/items/${kind}/${id}`, change)).item
      );
    },
    [send]
  );

  const restore = useCallback(
    (kind: Kind, id: string) =>
      send(
        `${kind}:${id}`,
        (cur) => cur && ({ ...cur, deletedAt: undefined } as Item),
        async () => (await api<{ item: Item }>('PUT', `/api/items/${kind}/${id}?restore=1`, {})).item
      ),
    [send]
  );

  const del = useCallback(
    async (kind: Kind, id: string, label?: string) => {
      const ok = await send(
        `${kind}:${id}`,
        (cur) => cur && ({ ...cur, deletedAt: new Date().toISOString() } as Item),
        async () => (await api('DELETE', `/api/items/${kind}/${id}`, {}), null)
      );
      if (ok && label) setToast({ text: `Deleted ${label}.`, undo: () => void restore(kind, id) });
      return ok;
    },
    [send, restore]
  );

  const erase = useCallback(
    (kind: Kind, id: string) =>
      send(`${kind}:${id}`, () => undefined, async () => (await api('DELETE', `/api/items/${kind}/${id}?erase=1`, {}), null)),
    [send]
  );

  /** After signing in: any earlier sign-out is over. */
  const signedIn = useCallback(() => {
    stored.set(OUT, null);
    distrust.current = true;
    return refresh();
  }, [refresh]);

  const signOut = useCallback(async () => {
    stored.set(OUT, '1');
    lock();
    // If this doesn't get through, the next load finishes it.
    await api('DELETE', '/api/session', {}).then(() => stored.set(OUT, null), () => {});
  }, [lock]);

  const trip = useMemo(() => toTrip(snap?.items ?? []), [snap?.items]);

  return {
    phase, problem, offline, trip, items: snap?.items ?? [], log: snap?.log ?? [], feed: snap?.feed ?? '', invite: snap?.invite ?? false,
    accounts: snap?.accounts ?? [], agentKey: snap?.key ?? '', me: snap?.me ?? null, put, del, restore, erase, refresh, signedIn, signOut, toast, setToast,
  };
}

export type TripData = ReturnType<typeof useTripData>;
