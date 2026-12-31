import { agentKey, feedToken } from '../../server/accounts.ts';
import { gate, json, route } from '../../server/auth.ts';
import { getStore, passcode } from '../../server/config.ts';
import { recent } from '../../lib/trip.ts';
import { readAll } from '../../server/items.ts';

export const prerender = false;

/** The whole trip, or just `{ rev }` when `?rev=` is already up to date. */
export const GET = route(async (ctx) => {
  const me = await gate(ctx);
  const store = getStore();
  // Read before the items: at worst the client re-fetches once too often.
  const rev = await store.rev();
  if (ctx.url.searchParams.get('rev') === String(rev)) return json({ rev });
  const [items, log, accounts, feed, key] = await Promise.all([readAll(store), store.log(400), store.accountIds(), feedToken(store), agentKey(store, me)]);
  return json({ rev, me, items, log: recent(log), accounts, key, feed: `/api/calendar/${feed}.ics`, invite: passcode() !== null });
});
