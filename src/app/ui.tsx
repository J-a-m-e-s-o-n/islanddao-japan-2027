/** Small shared pieces. */
import { createContext, useContext, useEffect, useRef, type ReactNode } from 'react';
import { LINES } from '../lib/schema.ts';
import type { TripData } from './client.ts';

export type View = 'home' | 'days' | 'ideas' | 'plan' | 'todos' | 'money' | 'info';

interface Ctx extends TripData {
  today: string;
  go: (view: View) => void;
  openIdea: (id: string) => void;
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
    /** First letter, or two when somebody else shares it. */
    letter: (id?: string) => {
      const name = find(id)?.name ?? '?';
      const first = [...name][0].toUpperCase();
      const shared = trip.person.some((p) => p.id !== id && [...p.name][0].toUpperCase() === first);
      return shared ? first + ([...name][1] ?? '').toLowerCase() : first;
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
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
  }, []);
  return (
    <dialog
      ref={ref}
      className="sheet"
      aria-label={title}
      onClose={onClose}
      onClick={(e) => e.target === ref.current && ref.current.close()}
    >
      <div className="sheet-body">
        <header className="sheet-head">
          <h2>{title}</h2>
          <button type="button" className="btn btn-quiet" onClick={() => ref.current?.close()}>Close</button>
        </header>
        {children}
      </div>
    </dialog>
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

export function PersonSelect({ name, value, none }: { name: string; value?: string | null; none?: string }) {
  const { trip } = useTrip();
  return (
    <select name={name} defaultValue={value ?? ''}>
      {none !== undefined && <option value="">{none}</option>}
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
