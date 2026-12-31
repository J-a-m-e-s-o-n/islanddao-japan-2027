import { useState } from 'react';
import { long } from '../lib/dates.ts';
import { PREP } from '../lib/prep.ts';
import type { Item } from '../lib/schema.ts';
import { todoState } from '../lib/trip.ts';
import { changed, idFor } from './client.ts';
import { Badges, Field, Linked, PersonSelect, read, SaveForm, Sheet, useFormId, useNames, useTrip } from './ui.tsx';

export default function Todos() {
  const { trip, items, me, today, put, del } = useTrip();
  const [editing, setEditing] = useState<Item<'todo'> | 'new' | null>(null);
  const names = useNames();
  // Deleted counts as dealt with: "doesn't apply to us" shouldn't come back.
  const missing = PREP.filter((p) => !items.some((t) => t.kind === 'todo' && t.title === p.title));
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
                <button type="button" className="linkish" aria-label={`Edit ${t.title}`} onClick={() => setEditing(t)}>Edit</button>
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
          <button type="button" className="btn" onClick={async () => { for (const p of missing) if (!(await put('todo', idFor('prep', p.title), p))) break; }}>Add them all</button>
        </section>
      )}
      {editing && <TodoSheet key={editing === 'new' ? 'new' : editing.id} todo={editing === 'new' ? undefined : editing} onClose={() => setEditing(null)} />}
    </>
  );
}

function TodoSheet({ todo, onClose }: { todo?: Item<'todo'>; onClose: () => void }) {
  const { put, del } = useTrip();
  const formId = useFormId(todo?.id);
  return (
    <Sheet title={todo ? 'Edit to-do' : 'Add a to-do'} onClose={onClose}>
      <SaveForm
        onSave={async (form) => {
          const v = read(form, ['title', 'notes', 'due', 'who']);
          const ok = await put('todo', formId(v.title), changed(todo, v));
          if (ok) onClose();
          return ok;
        }}
      >
        <Field label="What needs doing?"><input name="title" required maxLength={200} defaultValue={todo?.title} /></Field>
        <div className="row">
          <Field label="Whose job"><PersonSelect name="who" value={todo?.who} first={<><option value="">Anyone</option><option value="each">Everyone, separately</option></>} /></Field>
          <Field label="By"><input type="date" name="due" defaultValue={todo?.due} /></Field>
        </div>
        <Field label="Notes"><textarea name="notes" rows={2} maxLength={500} defaultValue={todo?.notes} /></Field>
        <div className="row">
          <button className="btn btn-go">{todo ? 'Save changes' : 'Add to-do'}</button>
          {todo && <button type="button" className="btn btn-danger" onClick={() => { void del('todo', todo.id, todo.title); onClose(); }}>Delete</button>}
        </div>
      </SaveForm>
    </Sheet>
  );
}
