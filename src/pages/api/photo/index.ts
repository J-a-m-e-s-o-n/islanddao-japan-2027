import { gate, json, route } from '../../../server/auth.ts';
import { getStore } from '../../../server/config.ts';
import { addPhoto, MAX_PHOTO } from '../../../server/photos.ts';

export const prerender = false;

/** Takes the picture itself as the body, and answers with where it now lives. */
export const POST = route(async (ctx) => {
  await gate(ctx);
  if (Number(ctx.request.headers.get('content-length') ?? 0) > MAX_PHOTO * 2) return json({ error: 'That picture is too big.' }, 413);
  const id = await addPhoto(getStore(), new Uint8Array(await ctx.request.arrayBuffer()));
  return json({ src: `/api/photo/${id}` });
});
