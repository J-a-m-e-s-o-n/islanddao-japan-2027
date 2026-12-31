import { changePassword, createAccount } from '../../../server/accounts.ts';
import { bodyOf, checkInvite, gate, guarded, ours, remember, route } from '../../../server/auth.ts';
import { getStore } from '../../../server/config.ts';

export const prerender = false;

/** Makes an account and signs in. */
export const POST = route(async (ctx) => {
  ours(ctx);
  const { name = '', password = '', code = '' } = await bodyOf(ctx);
  return remember(ctx, await guarded(ctx, name, async () => {
    checkInvite(code);
    return createAccount(getStore(), name, password);
    // Every one counts, so nobody can fill the trip with made-up people.
  }, false));
});

/** Changes your own password, which signs out your other devices and agents. */
export const PUT = route(async (ctx) => {
  const me = await gate(ctx, 'people');
  const { current = '', password = '' } = await bodyOf(ctx);
  return remember(ctx, await guarded(ctx, me, () => changePassword(getStore(), me, current, password)));
});
