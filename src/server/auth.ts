/**
 * Who gets in. With no passcode set, everyone with the address does. With one:
 *
 * People type it once and get a cookie; agents and the CLI send it as a bearer
 * token. It proves "you're one of us", not which one: who you are is a name you
 * pick, and friends are trusted not to pick someone else's.
 */
import { createHash, createHmac, scryptSync, timingSafeEqual } from 'node:crypto';
import type { APIContext } from 'astro';
import { getStore, passcode, SetupError } from './config.ts';

const COOKIE = 'trip';
const WINDOW = 600;
const MAX_TRIES = 20;

export const json = (body: unknown, status = 200, headers: Record<string, string> = {}): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'private, no-store', ...headers },
  });

/**
 * Tokens come from a deliberately slow hash of the passcode. The calendar
 * address gets pasted into Google, and shouldn't be a shortcut to guessing it.
 */
let derived: { code: string; key: Buffer } | null = null;
function tokenFor(purpose: string): string {
  const code = passcode() ?? '';
  if (derived?.code !== code) derived = { code, key: scryptSync(code, 'islanddao-japan-2027', 32) };
  return createHmac('sha256', derived.key).update(purpose).digest('base64url');
}

const same = (a: string, b: string): boolean => {
  const h = (s: string) => createHash('sha256').update(s).digest();
  return timingSafeEqual(h(a), h(b));
};

export const feedToken = (): string => tokenFor('calendar-v1');
export const isFeedToken = (t: string): boolean => same(t, feedToken());

/** Checks a typed or sent passcode, slowing down anyone who keeps guessing. */
async function checkCode(ctx: APIContext, attempt: string, via: 'join' | 'agent'): Promise<Response | null> {
  const code = passcode();
  if (code === null) return null;
  // Counted apart, so somebody's agent with an old passcode can't lock
  // everyone on the same wifi out of the site.
  const key = `${via}:${ctx.clientAddress}`;
  const store = getStore();
  // Count first, then look: otherwise a burst of guesses all get in before the
  // first one is counted. Right answers are taken off again.
  if ((await store.hit(key, WINDOW)) > MAX_TRIES) {
    return json({ error: 'Too many wrong passcodes. Try again in ten minutes.' }, 429);
  }
  if (same(attempt.trim(), code)) {
    await store.unhit(key);
    return null;
  }
  return json({ error: "That's not the passcode." }, 401);
}

export async function join(ctx: APIContext, attempt: string): Promise<Response> {
  const refused = await checkCode(ctx, attempt, 'join');
  if (refused) return refused;
  ctx.cookies.set(COOKIE, tokenFor('session-v1'), {
    httpOnly: true,
    secure: import.meta.env.PROD,
    sameSite: 'lax',
    path: '/',
    maxAge: 180 * 86_400,
  });
  return json({ ok: true });
}

export const leave = (ctx: APIContext): Response => {
  ctx.cookies.delete(COOKIE, { path: '/' });
  return json({ ok: true });
};

/** Null when allowed in, otherwise the response to send. */
export async function gate(ctx: APIContext): Promise<Response | null> {
  // Open. Browsers won't send another site's PUT or DELETE here without asking
  // first, and we never say yes, so there's nothing else to check.
  if (passcode() === null) return null;
  const bearer = /^Bearer (.+)$/i.exec(ctx.request.headers.get('authorization') ?? '')?.[1];
  if (bearer) return checkCode(ctx, bearer, 'agent');
  const cookie = ctx.cookies.get(COOKIE)?.value;
  if (!cookie || !same(cookie, tokenFor('session-v1'))) {
    return json({ error: 'Enter the group passcode first.' }, 401);
  }
  // Another site can make a browser send the cookie, but not this header.
  if (ctx.request.method !== 'GET' && ctx.request.headers.get('x-trip') !== '1') {
    return json({ error: 'Missing x-trip header.' }, 403);
  }
  return null;
}

/** Wraps a route so setup problems and crashes come back as readable JSON. */
export const route =
  (fn: (ctx: APIContext) => Promise<Response>) =>
  async (ctx: APIContext): Promise<Response> => {
    try {
      return await fn(ctx);
    } catch (e) {
      if (e instanceof SetupError) return json({ error: e.message, setup: true }, 503);
      console.error('[trip]', e);
      return json({ error: 'Something went wrong on the server. Check whether your change is there before trying again.' }, 500);
    }
  };
