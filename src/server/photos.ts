/**
 * Uploaded pictures. They're shrunk in the browser first, so they fit in the
 * same database as the trip and there's nothing else to set up. An item of kind
 * "photo" says which idea a picture belongs to; this only holds the bytes.
 */
import { randomBytes } from 'node:crypto';
import { Refused } from './items.ts';
import type { Store } from './store.ts';

/** Base64 adds a third, and the database takes requests up to 1 MB. */
export const MAX_PHOTO = 700_000;
const MAX_PHOTOS = 400;

/** Goes by the bytes, not by what the sender calls them. */
export function imageType(b: Uint8Array): string | null {
  const at = (i: number, ...bytes: number[]) => bytes.every((x, n) => b[i + n] === x);
  if (at(0, 0xff, 0xd8, 0xff)) return 'image/jpeg';
  if (at(0, 0x89, 0x50, 0x4e, 0x47)) return 'image/png';
  if (at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) return 'image/webp';
  return null;
}

/** Which way up the camera was held: 1 to 8, from the picture's EXIF. */
function orientation(exif: Buffer): number {
  const little = exif.toString('latin1', 0, 2) === 'II';
  const u16 = (at: number) => (little ? exif.readUInt16LE(at) : exif.readUInt16BE(at));
  const ifd = little ? exif.readUInt32LE(4) : exif.readUInt32BE(4);
  for (let i = 0; i < u16(ifd); i++) {
    const at = ifd + 2 + i * 12;
    if (u16(at) === 0x0112) return u16(at + 8);
  }
  return 1;
}

/**
 * Takes out what cameras hide in a JPEG, like where it was taken. The browser
 * already does this by redrawing, but agents send files as they are.
 */
export function stripped(bytes: Uint8Array): Uint8Array {
  const b = Buffer.from(bytes);
  if (imageType(b) !== 'image/jpeg') return b;
  const keep: Buffer[] = [];
  let turn = 1;
  let at = 2;
  // Marked sections, each with its length, until the picture itself (0xda).
  while (at + 4 <= b.length && b[at] === 0xff && b[at + 1] !== 0xda) {
    const end = at + 2 + b.readUInt16BE(at + 2);
    if (b[at + 1] === 0xe1) {
      if (b.toString('latin1', at + 4, at + 8) === 'Exif') {
        try { turn = orientation(b.subarray(at + 10, end)); } catch { /* damaged: leave it upright */ }
      }
      // 0xed is where Photoshop puts captions and places, 0xfe is comments.
    } else if (b[at + 1] !== 0xed && b[at + 1] !== 0xfe) keep.push(b.subarray(at, end));
    at = end;
  }
  // The one thing worth keeping, or a phone's photo lies on its side.
  const upright = turn > 1 && turn <= 8
    ? [Buffer.from([0xff, 0xe1, 0, 34, 0x45, 0x78, 0x69, 0x66, 0, 0, 0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 1, 1, 0x12, 0, 3, 0, 0, 0, 1, 0, turn, 0, 0, 0, 0, 0, 0])]
    : [];
  return Buffer.concat([b.subarray(0, 2), ...upright, ...keep, b.subarray(at)]);
}

export async function addPhoto(store: Store, bytes: Uint8Array): Promise<string> {
  if (bytes.length > MAX_PHOTO) throw new Refused(413, `That picture is too big. The most is ${MAX_PHOTO / 1000} KB.`);
  if (!imageType(bytes)) throw new Refused(400, 'Send a JPEG, PNG or WebP picture.');
  if ((await store.photoCount()) >= MAX_PHOTOS) throw new Refused(400, "There's no room for more pictures. Erase some first.");
  const id = randomBytes(9).toString('hex');
  await store.putPhoto(id, Buffer.from(stripped(bytes)).toString('base64'));
  return id;
}

export async function readPhoto(store: Store, id: string): Promise<{ bytes: Buffer; type: string } | null> {
  if (!/^[a-f0-9]{18}$/.test(id)) return null;
  const raw = await store.getPhoto(id);
  if (!raw) return null;
  const bytes = Buffer.from(raw, 'base64');
  return { bytes, type: imageType(bytes) ?? 'application/octet-stream' };
}
