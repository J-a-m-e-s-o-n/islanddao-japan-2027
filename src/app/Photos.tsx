/** Pictures of an idea: showing them, and adding them. */
import { useRef, useState } from 'react';
import type { Item } from '../lib/schema.ts';
import { photosOf } from '../lib/trip.ts';
import { ApiError, idFor, upload } from './client.ts';
import { useTrip } from './ui.tsx';

/**
 * A picture that won't load is left out, so whatever is behind it shows.
 * With `onBad`, leaving it out is up to whoever asked.
 */
export function Photo({ src, alt = '', lazy, onBad }: { src: string; alt?: string; lazy?: boolean; onBad?: (src: string) => void }) {
  const [bad, setBad] = useState('');
  if (bad === src) return null;
  // Keyed, or the last picture stays up under the new words until this one loads.
  return <img key={src} src={src} alt={alt} loading={lazy ? 'lazy' : undefined} decoding="async" draggable={false} referrerPolicy="no-referrer" onError={() => (onBad ?? setBad)(src)} />;
}

/** Longest side in pixels, then how hard to squeeze until it fits. */
const SIDE = 1400;
const SMALL_ENOUGH = 380_000;

/**
 * Shrinks a photo on the phone before it's sent. Redrawing it also drops what
 * the camera hid inside, like where it was taken.
 */
async function shrink(file: File): Promise<Blob> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    for (let side = SIDE; side > 300; side *= 0.75) {
      const by = Math.min(1, side / Math.max(img.naturalWidth, img.naturalHeight));
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(img.naturalWidth * by);
      canvas.height = Math.round(img.naturalHeight * by);
      const pen = canvas.getContext('2d')!;
      pen.fillStyle = '#fff';
      pen.fillRect(0, 0, canvas.width, canvas.height);
      pen.drawImage(img, 0, 0, canvas.width, canvas.height);
      for (const quality of [0.82, 0.68]) {
        const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/jpeg', quality));
        if (blob && blob.size <= SMALL_ENOUGH) return blob;
      }
    }
  } catch { /* said below */ } finally {
    URL.revokeObjectURL(url);
  }
  throw new ApiError(0, `Couldn't read ${file.name || 'that picture'}. Try a JPEG or PNG.`);
}

/**
 * Pick from the phone or paste an address. Hands back where each one lives, or
 * with `onHold` the picture itself, to send once there's an idea to put it on.
 */
export function PhotoPicker({ onAdd, onHold, onBusy }: { onAdd: (src: string) => void; onHold?: (picture: Blob) => void; onBusy?: (busy: boolean) => void }) {
  const { setToast, offline } = useTrip();
  const [busy, setBusy] = useState(0);
  const [paste, setPaste] = useState(false);
  const address = useRef<HTMLInputElement>(null);

  const take = async (files: File[]) => {
    if (offline && !onHold) return setToast({ bad: true, text: "You're offline, so pictures can't be added yet." });
    if (files.length === 0) return;
    setBusy(files.length);
    onBusy?.(true);
    for (const f of files) {
      try {
        const small = await shrink(f);
        if (onHold) onHold(small);
        else onAdd(await upload(small));
      } catch (e) {
        setToast({ bad: true, text: `Picture not added. ${(e as Error).message}` });
      }
      setBusy((n) => n - 1);
    }
    onBusy?.(false);
  };
  const addAddress = () => {
    const src = address.current!.value.trim();
    if (!/^https:\/\/\S+$/i.test(src)) return setToast({ bad: true, text: 'Paste an address that starts with https://' });
    // Check it's a picture and not the page it's on.
    const test = new Image();
    test.referrerPolicy = 'no-referrer';
    test.onload = () => (onAdd(src), setPaste(false));
    test.onerror = () => setToast({ bad: true, text: "That address isn't a picture, or the site won't share it. Save the picture and add it from your device." });
    test.src = src;
  };
  return (
    <div className="photo-add">
      <label className={`btn${busy ? ' btn-busy' : ''}`}>
        {busy ? `Adding ${busy}…` : 'Add pictures'}
        <input type="file" accept="image/*" multiple disabled={busy > 0} onChange={(e) => {
          const files = [...(e.target.files ?? [])];
          e.target.value = '';
          void take(files);
        }} />
      </label>
      {!paste ? (
        <button type="button" className="linkish" onClick={() => setPaste(true)}>Paste an address</button>
      ) : (
        <span className="photo-paste">
          <input ref={address} type="url" aria-label="Address of a picture" placeholder="https://…/picture.jpg" autoFocus onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), addAddress())} />
          <button type="button" className="btn" onClick={addAddress}>Add</button>
        </span>
      )}
    </div>
  );
}

/** The same picture twice is one item, so pressing again does no harm. */
export const photoId = (idea: string, src: string) => `${idea}.${idFor('p', src)}`;

/** All of an idea's pictures, side by side, with a way to add and remove. */
export function Gallery({ idea }: { idea: Item<'idea'> }) {
  const { trip, items, put, del, restore } = useTrip();
  const photos = photosOf(trip, idea.id);
  const add = (src: string) => {
    const id = photoId(idea.id, src);
    // Taken off before, and now somebody wants it back.
    if (items.some((i) => i.kind === 'photo' && i.id === id && i.deletedAt)) void restore('photo', id);
    else void put('photo', id, { idea: idea.id, src });
  };
  return (
    // What's added here is saved at once, so it's not something the sheet should warn about losing.
    <section className="gallery-box" onInput={(e) => e.stopPropagation()}>
      {photos.length > 0 && (
        <ul className="gallery" aria-label={`Pictures of ${idea.title}`} tabIndex={0}>
          {photos.map((p, n) => (
            <li key={p.id}>
              <i>Didn't load</i>
              <a href={p.src} target="_blank" rel="noopener noreferrer"><Photo src={p.src} alt={`${idea.title}, picture ${n + 1} of ${photos.length}. Opens the whole picture`} lazy={n > 1} /></a>
              <span>
                {p.link && <a href={p.link} target="_blank" rel="noopener noreferrer">From {new URL(p.link).hostname.replace(/^www\./, '')}</a>}
                <button type="button" aria-label={`Remove picture ${n + 1}`} onClick={() => del('photo', p.id, 'the picture')}>Remove</button>
              </span>
            </li>
          ))}
        </ul>
      )}
      <PhotoPicker onAdd={add} />
    </section>
  );
}
