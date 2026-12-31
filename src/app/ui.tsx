/** Small shared pieces. */
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { LINES } from '../lib/schema.ts';
import { newId, type TripData } from './client.ts';

export type View = 'home' | 'days' | 'ideas' | 'stays' | 'plan' | 'todos' | 'money' | 'info';

interface Ctx extends TripData {
  today: string;
  /** A page, `vote`, or `plan/<idea>`. */
  go: (to: string) => void;
  openIdea: (id: string) => void;
  /** Open sheets. A message has to be drawn inside the top one to be seen. */
  sheets: number;
  setSheets: (fn: (n: number) => number) => void;
}
export const TripContext = createContext<Ctx>(null!);
export const useTrip = () => useContext(TripContext);

/** Names and colours survive someone being removed: old expenses need them. */
export function usePeople() {
  const { items, trip } = useTrip();
  const find = (id?: string) =>
    items.find((i) => i.kind === 'person' && i.id === id) as (typeof trip.person)[number] | undefined;
  return {
    name: (id?: string) => find(id)?.name ?? 'Someone',
    color: (id?: string) => LINES[find(id)?.line ?? -1]?.color ?? '#59636a',
    /** As few letters as tell them apart, up to three. */
    letter: (id?: string) => {
      const name = [...(find(id)?.name ?? '?')];
      const others = trip.person.filter((p) => p.id !== id).map((p) => p.name.toLowerCase());
      let n = 1;
      while (n < 3 && n < name.length && others.some((o) => o.startsWith(name.slice(0, n).join('').toLowerCase()))) n++;
      return name[0].toUpperCase() + name.slice(1, n).join('').toLowerCase();
    },
  };
}

/** The metro badge that stands for a person everywhere. */
export function Badge({ id, big, faded }: { id: string; big?: boolean; faded?: boolean }) {
  const p = usePeople();
  return (
    <span
      className={`badge${big ? ' badge-big' : ''}${faded ? ' badge-faded' : ''}`}
      style={{ borderColor: p.color(id) }}
      title={p.name(id)}
      role="img"
      aria-label={p.name(id)}
    >
      {p.letter(id)}
    </span>
  );
}

export const Badges = ({ ids, faded }: { ids: string[]; faded?: boolean }) => (
  <span className="badges">{ids.map((id) => <Badge key={id} id={id} faded={faded} />)}</span>
);

export function useNames() {
  const { name } = usePeople();
  const { me } = useTrip();
  return (ids: string[]) => {
    const list = ids.map((id) => (id === me ? 'you' : name(id)));
    return list.length < 2 ? (list[0] ?? '') : `${list.slice(0, -1).join(', ')} and ${list.at(-1)}`;
  };
}

export function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const { setSheets } = useTrip();
  const ref = useRef<HTMLDialogElement>(null);
  const typed = useRef(false);
  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
    setSheets((n) => n + 1);
    return () => setSheets((n) => n - 1);
  }, [setSheets]);
  /** A stray tap shouldn't throw away something half written. */
  const leave = () => !typed.current || confirm('Close without saving what you typed?');
  return (
    <dialog
      ref={ref}
      className="sheet"
      aria-label={title}
      onClose={onClose}
      onCancel={(e) => !leave() && e.preventDefault()}
      onClick={(e) => e.target === ref.current && leave() && ref.current.close()}
      onInput={() => (typed.current = true)}
      onSubmit={() => (typed.current = false)}
    >
      <div className="sheet-body">
        <header className="sheet-head">
          <h2>{title}</h2>
          <button type="button" className="btn btn-quiet" onClick={() => leave() && ref.current?.close()}>Close</button>
        </header>
        {children}
      </div>
      <Message />
    </dialog>
  );
}

export function Message() {
  const { toast, setToast } = useTrip();
  if (!toast) return null;
  return (
    <div className={`toast${toast.bad ? ' toast-bad' : ''}`} role={toast.bad ? 'alert' : 'status'}>
      <span>{toast.text}</span>
      {toast.undo && <button type="button" onClick={() => { setToast(null); toast.undo!(); }}>{toast.action ?? 'Undo'}</button>}
      <button type="button" aria-label="Dismiss" onClick={() => setToast(null)}>×</button>
    </div>
  );
}

/**
 * The id a form saves to. It stays the same while the form is open, so trying
 * again after a save that may or may not have worked can't add it twice.
 */
export function useFormId(existing?: string) {
  const ref = useRef(existing);
  return (title?: string) => (ref.current ??= newId(title ?? ''));
}

/**
 * A form that stays open, with everything still typed in, until the save has
 * actually worked. `onSave` returns whether it did.
 */
export function SaveForm({ onSave, className = 'form', children }: { onSave: (form: HTMLFormElement) => Promise<boolean>; className?: string; children: ReactNode }) {
  const { setToast } = useTrip();
  const [busy, setBusy] = useState(false);
  return (
    <form
      className={className}
      aria-busy={busy}
      onSubmit={async (e) => {
        e.preventDefault();
        if (busy) return;
        setBusy(true);
        // What was wrong last time may be fixed now.
        setToast(null);
        const ok = await onSave(e.currentTarget);
        // On success the sheet has usually gone, and this with it.
        if (!ok) setBusy(false);
      }}
    >
      <fieldset className="plainset" disabled={busy}>{children}</fieldset>
    </form>
  );
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="field">
      <span className="field-label">{label}</span>
      {children}
      {hint && <span className="field-hint">{hint}</span>}
    </label>
  );
}

export function PersonSelect({ name, value, first }: { name: string; value?: string | null; first?: ReactNode }) {
  const { trip } = useTrip();
  const people = usePeople();
  // Someone who has left must stay selected, or saving would quietly swap in
  // whoever happens to be first on the list.
  const left = value && value !== 'each' && !trip.person.some((p) => p.id === value);
  return (
    <select name={name} defaultValue={value ?? ''}>
      {first}
      {left && <option value={value}>{people.name(value)} (left the trip)</option>}
      {trip.person.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
    </select>
  );
}

/** Reads a form into a change: blank fields become null, which clears them. */
export function read(form: HTMLFormElement, fields: string[]): Record<string, any> {
  const f = new FormData(form);
  return Object.fromEntries(fields.map((k) => [k, String(f.get(k) ?? '').trim() || null]));
}

export const yen = (n: number) => `¥${n.toLocaleString('en-US')}`;

/** Turns addresses in plain notes into links. */
export function Linked({ text }: { text: string }) {
  return (
    <>
      {text.split(/(https?:\/\/[^\s<>"]+)/g).map((part, i) =>
        i % 2 ? <a key={i} href={part} target="_blank" rel="noopener noreferrer">{part.replace(/^https?:\/\/(www\.)?/, '').slice(0, 48)}</a> : part
      )}
    </>
  );
}
