import { gate, json, route } from '../../../../server/auth.ts';
import { getStore } from '../../../../server/config.ts';
import { dayWarnings, toTrip } from '../../../../lib/trip.ts';
import { erase, readAll, remove, save } from '../../../../server/items.ts';

export const prerender = false;

const MAX_BODY = 32_000;

/**
 * Creates or updates. Only the fields sent are changed, and null clears one.
 * `?restore=1` brings back something deleted.
 */
export const PUT = route(async (ctx) => {
  const by = await gate(ctx);
  const raw = await ctx.request.text();
  if (raw.length > MAX_BODY) return json({ error: "That's too long." }, 413);
  let body: unknown;
  try {
    body = JSON.parse(raw || '{}');
  } catch {
    return json({ error: 'The body must be JSON.' }, 400);
  }
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    return json({ error: 'The body must be a JSON object.' }, 400);
  }
  const restore = ctx.url.searchParams.get('restore') === '1';
  const { kind, id } = ctx.params;
  const item = await save(getStore(), kind!, id!, body as Record<string, unknown>, by, restore);
  // It's saved either way. This is for agents, who can't see the site's own warnings.
  const warnings = item.kind === 'idea' && item.date ? dayWarnings(toTrip(await readAll(getStore())), item) : [];
  return json({ item, ...(warnings.length ? { warnings } : {}) });
});

/** Hides it (restorable). `?erase=1` on something already hidden is final. */
export const DELETE = route(async (ctx) => {
  const by = await gate(ctx);
  const { kind, id } = ctx.params;
  if (ctx.url.searchParams.get('erase') === '1') await erase(getStore(), kind!, id!);
  else await remove(getStore(), kind!, id!, by);
  return json({ ok: true });
});
