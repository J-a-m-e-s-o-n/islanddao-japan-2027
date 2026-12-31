import { signIn } from '../../server/accounts.ts';
import { bodyOf, guarded, leave, ours, remember, route } from '../../server/auth.ts';
import { getStore, passcode } from '../../server/config.ts';

export const prerender = false;

/** Signs in with a name and password. */
export const POST = route(async (ctx) => {
  passcode();
  ours(ctx);
  const { name = '', password = '' } = await bodyOf(ctx);
  return remember(ctx, await guarded(ctx, name, () => signIn(getStore(), name, password)));
});

export const DELETE = route(async (ctx) => leave(ctx));
