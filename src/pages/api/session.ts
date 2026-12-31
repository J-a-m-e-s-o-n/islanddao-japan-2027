import { join, leave, route } from '../../server/auth.ts';

export const prerender = false;

export const POST = route(async (ctx) => {
  const body = (await ctx.request.json().catch(() => null)) as { passcode?: unknown } | null;
  return join(ctx, typeof body?.passcode === 'string' ? body.passcode.slice(0, 200) : '');
});

export const DELETE = route(async (ctx) => leave(ctx));
