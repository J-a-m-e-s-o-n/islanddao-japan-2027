import { feedToken, gate, json, route } from '../../server/auth.ts';
import { getStore, passcode } from '../../server/config.ts';
import { recent } from '../../lib/trip.ts';
import { readAll } from '../../server/items.ts';

export const prerender = false;

/** The whole trip, or just `{ rev }` when `?rev=` is already up to date. */
export const GET = route(async (ctx) => {
  const refused = await gate(ctx);
  if (refused) return refused;
  const store = getStore();
  // Read before the items: at worst the client re-fetches once too often.
  const rev = await store.rev();
  if (ctx.url.searchParams.get('rev') === String(rev)) return json({ rev });
  const [items, log] = await Promise.all([readAll(store), store.log(400)]);
  return json({ rev, items, log: recent(log), feed: `/api/calendar/${feedToken()}.ics`, open: passcode() === null });
});
