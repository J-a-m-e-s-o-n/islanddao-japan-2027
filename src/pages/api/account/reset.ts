import { resetPassword } from '../../../server/accounts.ts';
import { bodyOf, gate, json, route } from '../../../server/auth.ts';
import { getStore } from '../../../server/config.ts';

export const prerender = false;

/** Gives a friend who forgot theirs a temporary password, to pass on. */
export const POST = route(async (ctx) => {
  const me = await gate(ctx, 'people');
  const { person = '' } = await bodyOf(ctx);
  return json({ password: await resetPassword(getStore(), person, me) });
});
