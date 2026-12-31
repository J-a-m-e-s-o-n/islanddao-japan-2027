import { useState } from 'react';
import { long } from '../lib/dates.ts';
import { PREP } from '../lib/prep.ts';
import type { Item } from '../lib/schema.ts';
import { todoState } from '../lib/trip.ts';
import { newId } from './client.ts';
import { Badges, Field, Linked, read, Sheet, useNames, useTrip } from './ui.tsx';

export default function Todos() {
  const { trip, me, today, put, del } = useTrip();
  const [editing, setEditing] = useState<Item<'todo'> | 'new' | null>(null);
  const names = useNames();
  const missing = PREP.filter((p) => !trip.todo.some((t) => t.title === p.title));
  const list = trip.todo
    .map((t) => ({ t, s: todoState(trip, t) }))
    .sort((a, b) => Number(a.s.done) - Number(b.s.done) || (a.t.due ?? '9').localeCompare(b.t.due ?? '9') || a.t.createdAt.localeCompare(b.t.createdAt));

  return (
    <>
      <header className="page-head">
        <h1>To-do</h1>
        <button type="button" className="btn btn-go" onClick={() => setEditing('new')}>Add a to-do</button>
      </header>
      {list.length === 0 && <p className="empty">Nothing to do yet. Add your own, or start from the usual Japan prep.</p>}
      <ul className="todos">
        {list.map(({ t, s }) => {
          const id = `${t.id}.${t.who === 'each' ? me : 'all'}`;
          const mine = trip.tick.some((x) => x.id === id);
          return (
            <li key={t.id} className={s.done ? 'done' : ''}>
              <label className="tickbox">
                <input type="checkbox" checked={mine} onChange={() => (mine ? del('tick', id) : put('tick', id, { todo: t.id, person: me! }))} />
                <span>{t.title}</span>
              </label>
              <div className="todo-side">
                {t.due && !s.done && <em className={t.due < today ? 'tag tag-late' : 'tag'}>{t.due < today ? 'Was due' : 'By'} {long(t.due).slice(4)}</em>}
                {t.who === 'each' ? (s.left.length > 0 ? <span className="quiet">Left: {names(s.left)}</span> : <span className="quiet">Everyone's done</span>) : t.who ? <Badges ids={[t.who]} /> : <span className="quiet">Up for grabs</span>}
                <button type="button" className="linkish" onClick={() => setEditing(t)}>Edit</button>
              </div>
              {t.notes && !s.done && <p className="quiet"><Linked text={t.notes} /></p>}
            </li>
          );
        })}
      </ul>
      {missing.length > 0 && (
        <section className="panel">
          <h2>The usual Japan prep</h2>
          <p className="quiet">Passports, medicines, phone data, train cards and the like. {missing.length} to add; delete any that don't apply.</p>
          <button type="button" className="btn" onClick={async () => { for (const p of missing) if (!(await put('todo', newId(p.title), p))) break; }}>Add them all</button>
        </section>
      )}
      {editing && (
        <Sheet title={editing === 'new' ? 'Add a to-do' : 'Edit to-do'} onClose={() => setEditing(null)}>
          <form
            className="form"
            onSubmit={(e) => {
              e.preventDefault();
              const v = read(e.currentTarget, ['title', 'notes', 'due', 'who']);
              void put('todo', editing === 'new' ? newId(v.title) : editing.id, v);
              setEditing(null);
            }}
          >
            <Field label="What needs doing?"><input name="title" required maxLength={200} defaultValue={editing === 'new' ? '' : editing.title} /></Field>
            <div className="row">
              <Field label="Whose job"><WhoSelect value={editing === 'new' ? '' : editing.who} /></Field>
              <Field label="By"><input type="date" name="due" defaultValue={editing === 'new' ? '' : editing.due} /></Field>
            </div>
            <Field label="Notes"><textarea name="notes" rows={2} maxLength={500} defaultValue={editing === 'new' ? '' : editing.notes} /></Field>
            <div className="row">
              <button className="btn btn-go">{editing === 'new' ? 'Add to-do' : 'Save changes'}</button>
              {editing !== 'new' && <button type="button" className="btn btn-danger" onClick={() => { void del('todo', editing.id, editing.title); setEditing(null); }}>Delete</button>}
            </div>
          </form>
        </Sheet>
      )}
    </>
  );
}

function WhoSelect({ value }: { value?: string }) {
  const { trip } = useTrip();
  return (
    <select name="who" defaultValue={value ?? ''}>
      <option value="">Anyone</option>
      <option value="each">Everyone, separately</option>
      {trip.person.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
    </select>
  );
}
