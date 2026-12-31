import { isFeedToken, json, route } from '../../../server/auth.ts';
import { getStore } from '../../../server/config.ts';
import { readAll } from '../../../server/items.ts';
import { toIcs } from '../../../lib/ics.ts';
import { toTrip } from '../../../lib/trip.ts';

export const prerender = false;

/** Calendar apps can't sign in, so the unguessable address is the key. */
export const GET = route(async (ctx) => {
  if (!isFeedToken(ctx.params.token ?? '')) return json({ error: 'Not found' }, 404);
  const trip = toTrip(await readAll(getStore()));
  return new Response(toIcs(trip, ctx.url.searchParams.get('for') ?? undefined), {
    headers: { 'content-type': 'text/calendar; charset=utf-8', 'cache-control': 'private, max-age=300' },
  });
});
