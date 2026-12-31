/**
 * Where the trip is kept. Two implementations of one small interface:
 *
 *   - `redisStore`: production. Upstash Redis over its REST API, so plain
 *     fetch and no client library.
 *   - `fileStore`: local development, one JSON file. Never used on Vercel,
 *     where the disk is thrown away between requests.
 *
 * Every write is compare-and-set on ONE item. The caller reads an item, merges
 * its change and writes it back only if nobody else got there first.
 */
import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

export interface LogEntry {
  at: string;
  by?: string;
  action: 'added' | 'changed' | 'deleted' | 'restored';
  kind: string;
  id: string;
  label: string;
  /** "now Tue 16 Mar 20:30", "booked" */
  detail?: string;
}

export interface Store {
  /** Goes up on every write, so pollers can ask "anything new?" cheaply. */
  rev(): Promise<number>;
  /** `kind:id` → raw JSON. */
  all(): Promise<Map<string, string>>;
  log(limit: number): Promise<LogEntry[]>;
  /** Writes only if the stored value is still `expected` (null = not there). */
  cas(key: string, expected: string | null, next: string, entry: LogEntry): Promise<boolean>;
  /** Removes an item and every log line about it. Not undoable. */
  erase(keys: string[]): Promise<void>;
  /** Counts an attempt under `key`; the count resets after `seconds`. */
  hit(key: string, seconds: number): Promise<number>;
  /** Takes one back. */
  unhit(key: string): Promise<void>;
  /** What sign-ins are signed with: `fresh` the first time, the same ever after. */
  secret(fresh: string): Promise<string>;
  /** Someone's account and their person item, both raw, in one go. */
  account(id: string): Promise<{ account: string | null; person: string | null }>;
  /** Who has made an account. */
  accountIds(): Promise<string[]>;
  /** False if `onlyNew` and they already have one. */
  setAccount(id: string, account: string, how?: { onlyNew?: boolean; entry?: LogEntry }): Promise<boolean>;
  /** Uploaded pictures, as base64. Kept apart, so reading the trip stays quick. */
  putPhoto(id: string, base64: string): Promise<void>;
  getPhoto(id: string): Promise<string | null>;
  dropPhotos(ids: string[]): Promise<void>;
  photoCount(): Promise<number>;
}

const LOG_MAX = 500;

// --- Redis -------------------------------------------------------------------

const CAS = `
local cur = redis.call('HGET', KEYS[1], ARGV[1])
if (cur or '') ~= ARGV[2] then return 0 end
redis.call('HSET', KEYS[1], ARGV[1], ARGV[3])
redis.call('LPUSH', KEYS[3], ARGV[4])
redis.call('LTRIM', KEYS[3], 0, ${LOG_MAX - 1})
redis.call('INCR', KEYS[2])
return 1`;

const ERASE = `
for i = 1, #ARGV do redis.call('HDEL', KEYS[1], ARGV[i]) end
for _, line in ipairs(redis.call('LRANGE', KEYS[3], 0, -1)) do
  local ok, e = pcall(cjson.decode, line)
  if ok then
    for i = 1, #ARGV do
      if (e.kind .. ':' .. e.id) == ARGV[i] then redis.call('LREM', KEYS[3], 0, line) end
    end
  end
end
redis.call('INCR', KEYS[2])
return 1`;

const ACCOUNT = `return {redis.call('HGET', KEYS[1], ARGV[1]), redis.call('HGET', KEYS[2], 'person:' .. ARGV[1])}`;

const SET_ACCOUNT = `
if ARGV[3] == '1' and redis.call('HEXISTS', KEYS[1], ARGV[1]) == 1 then return 0 end
redis.call('HSET', KEYS[1], ARGV[1], ARGV[2])
if ARGV[4] ~= '' then
  redis.call('LPUSH', KEYS[3], ARGV[4])
  redis.call('LTRIM', KEYS[3], 0, ${LOG_MAX - 1})
end
redis.call('INCR', KEYS[2])
return 1`;

const HIT = `
local n = redis.call('INCR', KEYS[1])
if n == 1 then redis.call('EXPIRE', KEYS[1], ARGV[1]) end
return n`;

const UNHIT = `
if tonumber(redis.call('GET', KEYS[1]) or '0') > 0 then redis.call('DECR', KEYS[1]) end
return 1`;

export function redisStore(url: string, token: string, prefix: string): Store {
  const items = `${prefix}:items`;
  const rev = `${prefix}:rev`;
  const log = `${prefix}:log`;
  const photos = `${prefix}:photos`;
  const accounts = `${prefix}:accounts`;
  const secret = `${prefix}:secret`;

  async function run<T>(...command: (string | number)[]): Promise<T> {
    const res = await fetch(url, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify(command),
      signal: AbortSignal.timeout(8000),
    });
    const body = (await res.json().catch(() => null)) as { result?: T; error?: string } | null;
    // A reply that was cut short must never be mistaken for "nothing there":
    // that would show everyone an empty trip.
    if (!res.ok || !body || body.error || !('result' in body)) {
      throw new Error(`Redis ${command[0]} failed (${res.status}): ${body?.error ?? 'incomplete reply'}`);
    }
    return body.result as T;
  }

  return {
    rev: async () => Number((await run<string | null>('GET', rev)) ?? 0),
    all: async () => {
      const flat = (await run<string[] | null>('HGETALL', items)) ?? [];
      const out = new Map<string, string>();
      for (let i = 0; i < flat.length; i += 2) out.set(flat[i], flat[i + 1]);
      return out;
    },
    log: async (limit) =>
      ((await run<string[] | null>('LRANGE', log, 0, limit - 1)) ?? []).map((l) => JSON.parse(l)),
    cas: async (key, expected, next, entry) =>
      (await run<number>('EVAL', CAS, 3, items, rev, log, key, expected ?? '', next, JSON.stringify(entry))) === 1,
    erase: async (keys) => {
      await run('EVAL', ERASE, 3, items, rev, log, ...keys);
    },
    hit: (key, seconds) => run<number>('EVAL', HIT, 1, `${prefix}:hits:${key}`, seconds),
    unhit: async (key) => {
      await run('EVAL', UNHIT, 1, `${prefix}:hits:${key}`);
    },
    secret: async (fresh) => {
      await run('SET', secret, fresh, 'NX');
      const kept = await run<string | null>('GET', secret);
      if (!kept) throw new Error('Redis has no secret');
      return kept;
    },
    account: async (id) => {
      const [account, person] = await run<(string | null)[]>('EVAL', ACCOUNT, 2, accounts, items, id);
      return { account: account ?? null, person: person ?? null };
    },
    accountIds: async () => (await run<string[] | null>('HKEYS', accounts)) ?? [],
    setAccount: async (id, account, how = {}) =>
      (await run<number>('EVAL', SET_ACCOUNT, 3, accounts, rev, log, id, account, how.onlyNew ? '1' : '0', how.entry ? JSON.stringify(how.entry) : '')) === 1,
    putPhoto: async (id, base64) => {
      await run('HSET', photos, id, base64);
    },
    getPhoto: (id) => run<string | null>('HGET', photos, id),
    dropPhotos: async (ids) => {
      await run('HDEL', photos, ...ids);
    },
    photoCount: () => run<number>('HLEN', photos),
  };
}

// --- File --------------------------------------------------------------------

interface FileShape {
  rev: number;
  items: Record<string, string>;
  log: LogEntry[];
  secret?: string;
  accounts?: Record<string, string>;
}

export function fileStore(path: string): Store {
  const counts = new Map<string, { n: number; until: number }>();
  const photos = `${path}.photos`;
  let queue: Promise<unknown> = Promise.resolve();

  const read = async (): Promise<FileShape> => {
    try {
      return JSON.parse(await readFile(path, 'utf8'));
    } catch (e) {
      // Only a missing file means "new trip". Anything else must not be
      // mistaken for one, or the next write would wipe it.
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return { rev: 0, items: {}, log: [] };
      throw e;
    }
  };
  /** One change at a time, written to the side and swapped in whole. */
  const change = <T>(fn: (data: FileShape) => T | false): Promise<T | false> => {
    const next = queue.then(async () => {
      const data = await read();
      const result = fn(data);
      if (result === false) return false;
      data.rev++;
      await mkdir(dirname(path), { recursive: true });
      await writeFile(`${path}.tmp`, JSON.stringify(data, null, 1));
      await rename(`${path}.tmp`, path);
      return result;
    });
    queue = next.catch(() => {});
    return next;
  };
  const live = (key: string) => {
    const c = counts.get(key);
    return c && c.until > Date.now() ? c : null;
  };

  return {
    rev: async () => (await read()).rev,
    all: async () => new Map(Object.entries((await read()).items)),
    log: async (limit) => (await read()).log.slice(0, limit),
    cas: async (key, expected, next, entry) =>
      (await change((d) => {
        if ((d.items[key] ?? null) !== expected) return false;
        d.items[key] = next;
        d.log = [entry, ...d.log].slice(0, LOG_MAX);
        return true;
      })) === true,
    erase: async (keys) => {
      await change((d) => {
        for (const k of keys) delete d.items[k];
        d.log = d.log.filter((e) => !keys.includes(`${e.kind}:${e.id}`));
        return true;
      });
    },
    hit: async (key, seconds) => {
      const c = live(key) ?? { n: 0, until: Date.now() + seconds * 1000 };
      c.n++;
      counts.set(key, c);
      return c.n;
    },
    unhit: async (key) => {
      const c = live(key);
      if (c && c.n > 0) c.n--;
    },
    secret: async (fresh) => (await change((d) => (d.secret ??= fresh))) as string,
    account: async (id) => {
      const d = await read();
      return { account: d.accounts?.[id] ?? null, person: d.items[`person:${id}`] ?? null };
    },
    accountIds: async () => Object.keys((await read()).accounts ?? {}),
    setAccount: async (id, account, how = {}) =>
      (await change((d) => {
        if (how.onlyNew && d.accounts?.[id]) return false;
        d.accounts = { ...d.accounts, [id]: account };
        if (how.entry) d.log = [how.entry, ...d.log].slice(0, LOG_MAX);
        return true;
      })) === true,
    putPhoto: async (id, base64) => {
      await mkdir(photos, { recursive: true });
      await writeFile(join(photos, id), base64);
    },
    getPhoto: (id) => readFile(join(photos, id), 'utf8').catch(() => null),
    dropPhotos: async (ids) => {
      for (const id of ids) await rm(join(photos, id), { force: true });
    },
    photoCount: async () => (await readdir(photos).catch(() => [])).length,
  };
}
