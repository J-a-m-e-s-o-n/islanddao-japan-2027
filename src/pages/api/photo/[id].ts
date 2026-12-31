import { gate, json, route } from '../../../server/auth.ts';
import { getStore } from '../../../server/config.ts';
import { readPhoto } from '../../../server/photos.ts';

export const prerender = false;

export const GET = route(async (ctx) => {
  await gate(ctx);
  const photo = await readPhoto(getStore(), ctx.params.id ?? '');
  if (!photo) return json({ error: 'No such picture.' }, 404);
  return new Response(new Uint8Array(photo.bytes), {
    headers: {
      'content-type': photo.type,
      'x-content-type-options': 'nosniff',
      // A picture never changes, but only this person's browser may keep it.
      'cache-control': 'private, max-age=604800, immutable',
    },
  });
});
