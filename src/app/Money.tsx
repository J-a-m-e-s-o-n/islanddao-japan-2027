import { useState } from 'react';
import { long } from '../lib/dates.ts';
import type { Item } from '../lib/schema.ts';
import { balances, settlements } from '../lib/trip.ts';
import { newId } from './client.ts';
import { Badge, Field, PersonSelect, read, Sheet, useNames, usePeople, useTrip, yen } from './ui.tsx';

export default function Money() {
  const { trip, me, today, put, del } = useTrip();
  const { name } = usePeople();
  const names = useNames();
  const [editing, setEditing] = useState<Item<'expense'> | 'new' | null>(null);
  const due = settlements(trip);
  const spent = trip.expense.filter((e) => !e.settle);
  const total = spent.reduce((n, e) => n + e.yen, 0);
  const cur = editing === 'new' ? null : editing;

  return (
    <>
      <header className="page-head">
        <h1>Money</h1>
        <button type="button" className="btn btn-go" onClick={() => setEditing('new')}>Add an expense</button>
      </header>
      {trip.expense.length === 0 ? (
        <p className="empty">Whoever pays adds it here in yen. The site works out who owes whom, so nobody has to chase.</p>
      ) : (
        <>
          <div className="cols">
            <section className="panel">
              <h2>To settle up</h2>
              {due.length === 0 ? <p className="quiet">All square.</p> : (
                <ul className="owes">
                  {due.map((s) => (
                    <li key={s.from + s.to}>
                      <Badge id={s.from} /><span>{s.from === me ? 'You pay' : `${name(s.from)} pays`} {s.to === me ? 'you' : name(s.to)}</span><b>{yen(s.yen)}</b>
                      <button
                        type="button"
                        className="btn"
                        onClick={() => put('expense', newId('paid-back'), { title: 'Paid back', yen: s.yen, paidBy: s.from, split: [s.to], settle: true, date: today >= '2027-01-01' ? today : null })}
                      >
                        Mark paid
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>
            <section className="panel">
              <h2>Balance</h2>
              <ul className="owes">
                {[...balances(trip)].map(([p, n]) => (
                  <li key={p}><Badge id={p} /><span>{name(p)}</span><b className={n < 0 ? 'minus' : ''}>{n > 0 ? `is owed ${yen(n)}` : n < 0 ? `owes ${yen(-n)}` : 'even'}</b></li>
                ))}
              </ul>
              <p className="quiet">{yen(total)} spent together so far.</p>
            </section>
          </div>
          <ul className="ledger">
            {trip.expense.slice().sort((a, b) => (b.date ?? b.createdAt).localeCompare(a.date ?? a.createdAt)).map((e) => (
              <li key={e.id}>
                <button type="button" onClick={() => setEditing(e)}>
                  <Badge id={e.paidBy} />
                  <span><b>{e.settle ? `${name(e.paidBy)} paid back ${name(e.split[0])}` : e.title}</b><small>{e.settle ? '' : `${name(e.paidBy)} paid for ${names(e.split)}`}{e.date ? ` · ${long(e.date)}` : ''}</small></span>
                  <b>{yen(e.yen)}</b>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      {editing && (
        <Sheet title={cur ? 'Edit expense' : 'Add an expense'} onClose={() => setEditing(null)}>
          <form
            className="form"
            onSubmit={(e) => {
              e.preventDefault();
              const v = read(e.currentTarget, ['title', 'yen', 'paidBy', 'date']);
              const split = new FormData(e.currentTarget).getAll('split').map(String);
              void put('expense', cur?.id ?? newId(v.title), { ...v, yen: Number(v.yen), split });
              setEditing(null);
            }}
          >
            <Field label="What for?"><input name="title" required maxLength={120} defaultValue={cur?.title} /></Field>
            <div className="row">
              <Field label="Total in yen"><input name="yen" type="number" inputMode="numeric" min={1} max={10000000} step={1} required defaultValue={cur?.yen} /></Field>
              <Field label="Paid by"><PersonSelect name="paidBy" value={cur?.paidBy ?? me} /></Field>
              <Field label="Day"><input type="date" name="date" min="2027-01-01" max="2027-12-31" defaultValue={cur?.date ?? (today >= '2027-01-01' ? today : undefined)} /></Field>
            </div>
            <SplitPicker split={cur?.split} />
            <div className="row">
              <button className="btn btn-go">{cur ? 'Save changes' : 'Add expense'}</button>
              {cur && <button type="button" className="btn btn-danger" onClick={() => { void del('expense', cur.id, cur.title); setEditing(null); }}>Delete</button>}
            </div>
          </form>
        </Sheet>
      )}
    </>
  );
}

function SplitPicker({ split }: { split?: string[] }) {
  const { trip } = useTrip();
  const { name } = usePeople();
  // Anyone since removed stays on an old expense, or its sums would change.
  const ids = [...new Set([...trip.person.map((p) => p.id), ...(split ?? [])])];
  const [on, setOn] = useState(split ?? trip.person.map((p) => p.id));
  return (
    <fieldset className="field">
      <legend className="field-label">Split equally between</legend>
      <div className="checks">
        {ids.map((id) => (
          <label key={id}>
            <input type="checkbox" name="split" value={id} checked={on.includes(id)} required={on.length === 0} onChange={() => setOn(on.includes(id) ? on.filter((x) => x !== id) : [...on, id])} />
            <span>{name(id)}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
