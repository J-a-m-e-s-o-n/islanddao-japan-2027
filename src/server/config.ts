/** Reads the environment once, and refuses to run half-configured. */
import { getSecret } from 'astro:env/server';
import { fileStore, redisStore, type Store } from './store.ts';

export class SetupError extends Error {}

export const MIN_PASSCODE = 10;

/**
 * The code people need to make an account, or null when none is set: then
 * anyone with the address can. One that's set but guessable locks the site
 * shut, because whoever set it thinks it's protecting something.
 */
export function passcode(): string | null {
  const code = getSecret('TRIP_PASSCODE')?.trim();
  if (!code) return null;
  if (!import.meta.env.DEV && code.length < MIN_PASSCODE) {
    throw new SetupError(`TRIP_PASSCODE is too short to protect a public site. Use at least ${MIN_PASSCODE} characters, or remove it to let anyone with the address make an account, then redeploy.`);
  }
  // So it can be typed on anyone's phone.
  if (!/^[\x20-\x7e]+$/.test(code)) {
    throw new SetupError('TRIP_PASSCODE can only use plain English letters, numbers and symbols. Change it, then redeploy.');
  }
  return code;
}

let store: Store | null = null;

export function getStore(): Store {
  if (store) return store;
  // Vercel's Upstash integration sets the KV_ names; a database made on
  // Upstash's own site uses the UPSTASH_ ones.
  const url = getSecret('KV_REST_API_URL') ?? getSecret('UPSTASH_REDIS_REST_URL');
  const token = getSecret('KV_REST_API_TOKEN') ?? getSecret('UPSTASH_REDIS_REST_TOKEN');
  if (url && token) {
    const where = getSecret('VERCEL_ENV') ?? (import.meta.env.DEV ? 'local' : null);
    if (!where) {
      throw new SetupError('VERCEL_ENV is missing, so previews could overwrite the real trip. In Vercel → Settings → Environment Variables, turn on "Automatically expose System Environment Variables", then redeploy.');
    }
    // Preview deployments share the database with production, so they get
    // their own keys. Otherwise trying out a branch would edit the real trip.
    store = redisStore(url, token, `islanddao-japan-2027:${where}`);
  } else if (import.meta.env.DEV) {
    store = fileStore('.data/trip.json');
  } else {
    throw new SetupError('No database connected. In Vercel → Storage, add Upstash Redis to this project, then redeploy.');
  }
  return store;
}
