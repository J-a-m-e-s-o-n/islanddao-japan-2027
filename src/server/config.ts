/** Reads the environment once, and refuses to run half-configured. */
import { getSecret } from 'astro:env/server';
import { fileStore, redisStore, type Store } from './store.ts';

export class SetupError extends Error {}

const DEV_PASSCODE = 'tokyo-dev';
export const MIN_PASSCODE = 10;

/** The group's shared code. Missing or guessable in production = locked shut. */
export function passcode(): string {
  const code = getSecret('TRIP_PASSCODE')?.trim();
  if (import.meta.env.DEV && !code) return DEV_PASSCODE;
  if (!code) {
    throw new SetupError('TRIP_PASSCODE is not set. Add it in Vercel → Settings → Environment Variables, then redeploy.');
  }
  if (!import.meta.env.DEV && code.length < MIN_PASSCODE) {
    throw new SetupError(`TRIP_PASSCODE is too short to protect a public site. Use at least ${MIN_PASSCODE} characters, then redeploy.`);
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
    // Preview deployments share the database with production, so they get
    // their own keys. Otherwise trying out a branch would edit the real trip.
    store = redisStore(url, token, `islanddao-japan-2027:${getSecret('VERCEL_ENV') ?? 'local'}`);
  } else if (import.meta.env.DEV) {
    store = fileStore('.data/trip.json');
  } else {
    throw new SetupError('No database connected. In Vercel → Storage, add Upstash Redis to this project, then redeploy.');
  }
  return store;
}
