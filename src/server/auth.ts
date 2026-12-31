/**
 * Who gets in: people with an account, and their agents. A browser keeps a
 * cookie, an agent sends its person's key as a bearer token. Either one says
 * which person it is, so the name on a change can't be made up.
 */
import type { APIContext } from 'astro';
import { same, whoIs, type SignedIn } from './accounts.ts';
import { getStore, passcode, SetupError } from './config.ts';
import { Refused, sameName } from './items.ts';

const COOKIE = 'trip';
const WINDOW = 600;
const MAX_TRIES = 20;
/** Higher, so a stranger's guesses don't easily lock a friend out. */
const MAX_TRIES_NAME = 100;

export const json = (body: unknown, status = 200, headers: Record<string, string> = {}): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'private, no-store', ...headers },
  });

/**
 * Runs something that checks a password or code, slowing down anyone who keeps
 * guessing. Counts first, then looks: otherwise a burst of guesses all get in
 * before the first one is counted. Right answers are taken off again.
 */
export async function guarded<T>(ctx: APIContext, name: string, check: () => Promise<T>, forgive = true): Promise<T> {
  // Say what's wrong with a half-finished setup before anything else.
  passcode();
  const store = getStore();
  const keys: [string, number][] = [[`ip:${ctx.clientAddress}`, MAX_TRIES], [`name:${sameName(name).slice(0, 80)}`, MAX_TRIES_NAME]];
  for (const [key, most] of keys) {
    if ((await store.hit(key, WINDOW)) > most) throw new Refused(429, 'Too many tries. Wait ten minutes, then try again.');
  }
  const out = await check();
  if (forgive) for (const [key] of keys) await store.unhit(key);
  return out;
}

/** With TRIP_PASSCODE set, only people who know it can make an account. */
export function checkInvite(code: string): void {
  const wanted = passcode();
  if (wanted !== null && !same(code.trim(), wanted)) throw new Refused(403, code ? "That's not the group code." : 'Enter the group code to make an account.');
}

export function remember(ctx: APIContext, who: SignedIn): Response {
  ctx.cookies.set(COOKIE, who.session, {
    httpOnly: true,
    secure: import.meta.env.PROD,
    sameSite: 'lax',
    path: '/',
    // The longest a browser allows.
    maxAge: 400 * 86_400,
  });
  return json({ me: who.person });
}

export const leave = (ctx: APIContext): Response => {
  ctx.cookies.delete(COOKIE, { path: '/' });
  return json({ ok: true });
};

/** Another site can make a browser send the cookie, but not this header. */
export function ours(ctx: APIContext): void {
  if (ctx.request.method !== 'GET' && ctx.request.headers.get('x-trip') !== '1') throw new Refused(403, 'Missing x-trip header.');
}

/** Whoever is asking, or it throws. `people` turns agents away. */
export async function gate(ctx: APIContext, only?: 'people'): Promise<string> {
  // Fail on a half-finished setup before anything else.
  passcode();
  const bearer = /^Bearer (.+)$/i.exec(ctx.request.headers.get('authorization') ?? '')?.[1];
  if (bearer) {
    if (only) throw new Refused(403, 'Passwords can only be changed by a person, on the site.');
    const who = await whoIs(getStore(), 'agent', bearer.trim());
    if (!who) throw new Refused(401, "That key doesn't work. Copy a new one on the site: Info → Copy message for your agent.");
    return who;
  }
  const cookie = ctx.cookies.get(COOKIE)?.value;
  const who = cookie ? await whoIs(getStore(), 'session', cookie) : null;
  if (!who) throw new Refused(401, 'Sign in first. Agents: send the key your user gets from Info → Copy message for your agent.');
  ours(ctx);
  return who;
}

export async function bodyOf(ctx: APIContext): Promise<Record<string, string>> {
  const body = await ctx.request.json().catch(() => null);
  const strings = Object.entries(body && typeof body === 'object' ? body : {}).filter(([, v]) => typeof v === 'string');
  return Object.fromEntries(strings.map(([k, v]) => [k, (v as string).slice(0, 500)]));
}

/** Wraps a route so refusals, setup problems and crashes come back as readable JSON. */
export const route =
  (fn: (ctx: APIContext) => Promise<Response>) =>
  async (ctx: APIContext): Promise<Response> => {
    try {
      return await fn(ctx);
    } catch (e) {
      if (e instanceof Refused) return json({ error: e.message }, e.status);
      if (e instanceof SetupError) return json({ error: e.message, setup: true }, 503);
      console.error('[trip]', e);
      return json({ error: 'Something went wrong on the server. Check whether your change is there before trying again.' }, 500);
    }
  };
