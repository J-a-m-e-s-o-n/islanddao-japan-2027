/** The page's copy of the trip: loads it, keeps it fresh, sends changes. */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { DataOf, Item, Kind } from '../lib/schema.ts';
import { toTrip } from '../lib/trip.ts';

export interface LogEntry {
  at: string;
  by?: string;
  action: 'added' | 'changed' | 'deleted' | 'restored';
  kind: Kind;
  id: string;
  label: string;
}
interface Snapshot {
  rev: number;
  items: Item[];
  log: LogEntry[];
  feed: string;
}
export interface Toast {
  text: string;
  bad?: boolean;
  undo?: () => void;
}

const CACHE = 'islanddao-trip-cache-v1';
const ME = 'islanddao-trip-me';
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

export async function api<T>(method: string, path: string, body?: unknown, me?: string | null): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      headers: {
        'x-trip': '1',
        ...(me ? { 'x-trip-person': me } : {}),
        ...(method === 'GET' ? {} : { 'content-type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, "You're offline.");
  }
  const data = await res.json().catch(() => ({ error: `The server answered ${res.status}.` }));
  if (!res.ok) throw new ApiError(res.status, data.error ?? 'Something went wrong.');
  return data as T;
}

/** Readable ids, so an agent looking at the raw data can follow it. */
export function newId(title = ''): string {
  const slug = title.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32);
  const tail = Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) => (b % 36).toString(36)).join('');
  return slug ? `${slug.replace(/-+$/, '')}-${tail}` : `x${tail}`;
}

/** What a change may contain: any field of the kind, or null to clear it. */
export type Change<K extends Kind> = { [F in keyof DataOf<K>]?: DataOf<K>[F] | null };

export type Phase = 'loading' | 'locked' | 'ready' | 'broken';

export function useTripData() {
  const [snap, setSnap] = useState<Snapshot | null>(null);
  const [phase, setPhase] = useState<Phase>('loading');
  const [problem, setProblem] = useState('');
  const [offline, setOffline] = useState(false);
  const [me, setMeState] = useState<string | null>(null);
  const [toast, setToast] = useState<Toast | null>(null);

  const snapRef = useRef(snap);
  snapRef.current = snap;
  const meRef = useRef(me);
  meRef.current = me;
  /** Writes in flight, and a counter that moves on every local change. */
  const writing = useRef(0);
  const edits = useRef(0);
  /** Changes to the same item go out in the order they were made. */
  const queues = useRef(new Map<string, Promise<unknown>>());

  const lock = useCallback(() => {
    stored.set(CACHE, null);
    setSnap(null);
    setPhase('locked');
  }, []);

  const refresh = useCallback(async () => {
    const at = edits.current;
    try {
      const rev = snapRef.current?.rev;
      const next = await api<Partial<Snapshot> & { rev: number }>('GET', `/api/trip${rev === undefined ? '' : `?rev=${rev}`}`);
      setOffline(false);
      setPhase('ready');
      // Anything changed here since we asked is newer than this answer.
      if (!next.items || at !== edits.current || writing.current > 0) return;
      setSnap(next as Snapshot);
      stored.set(CACHE, JSON.stringify(next));
    } catch (e) {
      const err = e as ApiError;
      if (err.status === 401) return lock();
      if (snapRef.current) return setOffline(true);
      const cached = stored.get(CACHE);
      if (cached && err.status !== 503) {
        try {
          // rev -1 so the next successful poll always fetches everything.
          setSnap({ ...JSON.parse(cached), rev: -1 });
          setOffline(true);
          setPhase('ready');
          return;
        } catch { /* unreadable cache: fall through */ }
      }
      setProblem(err.message);
      setPhase('broken');
    }
  }, [lock]);

  useEffect(() => {
    setMeState(stored.get(ME));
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
      edits.current++;
      writing.current++;
      patch(key, optimistic);
      const run = (queues.current.get(key) ?? Promise.resolve()).catch(() => {}).then(call);
      queues.current.set(key, run);
      let ok = true;
      try {
        const saved = await run;
        // A later change to the same item is already on screen; leave it.
        if (saved && queues.current.get(key) === run) patch(key, () => saved);
      } catch (e) {
        ok = false;
        const err = e as ApiError;
        if (err.status === 401) lock();
        setToast({ bad: true, text: `Not saved. ${err.message}` });
      }
      writing.current--;
      if (writing.current === 0) {
        queues.current.clear();
        // After a failure the screen is ahead of the server: fetch it all.
        if (!ok) setSnap((s) => (s ? { ...s, rev: -1 } : s));
        setTimeout(refresh, 0);
      }
      return ok;
    },
    [lock, refresh]
  );

  const put = useCallback(
    <K extends Kind>(kind: K, id: string, change: Change<K>): Promise<boolean> => {
      const now = new Date().toISOString();
      return send(
        `${kind}:${id}`,
        (cur) => {
          const next: Record<string, unknown> = {
            createdAt: now, createdBy: meRef.current ?? undefined, ...cur, ...change,
            kind, id, updatedAt: now, deletedAt: undefined,
          };
          for (const k of Object.keys(next)) if (next[k] === null || next[k] === undefined) delete next[k];
          return next as unknown as Item;
        },
        async () => (await api<{ item: Item }>('PUT', `/api/items/${kind}/${id}`, change, meRef.current)).item
      );
    },
    [send]
  );

  const restore = useCallback(
    (kind: Kind, id: string) =>
      send(
        `${kind}:${id}`,
        (cur) => cur && ({ ...cur, deletedAt: undefined } as Item),
        async () => (await api<{ item: Item }>('PUT', `/api/items/${kind}/${id}?restore=1`, {}, meRef.current)).item
      ),
    [send]
  );

  const del = useCallback(
    async (kind: Kind, id: string, label?: string) => {
      const ok = await send(
        `${kind}:${id}`,
        (cur) => cur && ({ ...cur, deletedAt: new Date().toISOString() } as Item),
        async () => (await api('DELETE', `/api/items/${kind}/${id}`, {}, meRef.current), null)
      );
      if (ok && label) setToast({ text: `Deleted ${label}.`, undo: () => void restore(kind, id) });
      return ok;
    },
    [send, restore]
  );

  const erase = useCallback(
    (kind: Kind, id: string) =>
      send(`${kind}:${id}`, () => undefined, async () => (await api('DELETE', `/api/items/${kind}/${id}?erase=1`, {}, meRef.current), null)),
    [send]
  );

  const setMe = useCallback((id: string | null) => {
    stored.set(ME, id);
    setMeState(id);
  }, []);

  const signOut = useCallback(async () => {
    await api('DELETE', '/api/session', {}).catch(() => {});
    lock();
  }, [lock]);

  const trip = useMemo(() => toTrip(snap?.items ?? []), [snap?.items]);

  return {
    phase, problem, offline, trip, items: snap?.items ?? [], log: snap?.log ?? [], feed: snap?.feed ?? '',
    me, setMe, put, del, restore, erase, refresh, signOut, toast, setToast,
  };
}

export type TripData = ReturnType<typeof useTripData>;
