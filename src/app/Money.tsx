import { useState } from 'react';
import { long } from '../lib/dates.ts';
import type { Item } from '../lib/schema.ts';
import { balances, settlements } from '../lib/trip.ts';
import { changed, idFor, type Change } from './client.ts';
import { Badge, Field, PersonSelect, read, SaveForm, Sheet, useFormId, useNames, usePeople, useTrip, yen } from './ui.tsx';

export default function Money() {
  const { trip, items, me, today, put, del, setToast } = useTrip();
  const { name } = usePeople();
  const names = useNames();
  const [editing, setEditing] = useState<Item<'expense'> | 'new' | null>(null);
  const due = settlements(trip);
  const spent = trip.expense.filter((e) => !e.settle);
  const total = spent.reduce((n, e) => n + e.yen, 0);
  const settle = async (s: { from: string; to: string; yen: number }, data: Change<'expense'>) => {
    // The same debt gives the same id, so if both of you press it, it's still
    // one payment.
    const seen = items.filter((i) => i.kind === 'expense').map((i) => i.id).sort();
    const id = idFor('paid-back', s.from, s.to, s.yen, ...seen);
    if (await put('expense', id, data)) {
      setToast({ text: `${name(s.from)} paid ${name(s.to)} ${yen(s.yen)}.`, undo: () => void del('expense', id) });
    }
  };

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
                        aria-label={`Mark ${yen(s.yen)} from ${name(s.from)} to ${name(s.to)} as paid`}
                        onClick={() => settle(s, { title: 'Paid back', yen: s.yen, paidBy: s.from, split: [s.to], settle: true, date: today >= '2027-01-01' ? today : null })}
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
      {editing && <ExpenseSheet key={editing === 'new' ? 'new' : editing.id} cur={editing === 'new' ? undefined : editing} onClose={() => setEditing(null)} />}
    </>
  );
}

function ExpenseSheet({ cur, onClose }: { cur?: Item<'expense'>; onClose: () => void }) {
  const { me, today, put, del, setToast } = useTrip();
  const formId = useFormId(cur?.id);
  return (
    <Sheet title={cur ? 'Edit expense' : 'Add an expense'} onClose={onClose}>
      <SaveForm
        onSave={async (form) => {
          const v = read(form, ['title', 'yen', 'paidBy', 'date']);
          const f = new FormData(form);
          const split = f.getAll('split').map(String);
          const exact = f.has('exact') && split.length > 0;
          const amounts = exact ? Object.fromEntries(split.map((p) => [p, Number(f.get(`amount-${p}`) || 0)])) : null;
          const total = Object.values(amounts ?? {}).reduce((a, b) => a + b, 0);
          if (exact && total !== Number(v.yen)) {
            setToast({ bad: true, text: `Those add up to ${yen(total)}, not ${yen(Number(v.yen))}.` });
            return false;
          }
          const ok = await put('expense', formId(v.title), changed(cur, { ...v, yen: Number(v.yen), split, amounts }));
          if (ok) onClose();
          return ok;
        }}
      >
        <Field label="What for?"><input name="title" required maxLength={120} defaultValue={cur?.title} /></Field>
        <div className="row">
          <Field label="Total in yen"><input name="yen" type="number" inputMode="numeric" min={1} max={10000000} step={1} required defaultValue={cur?.yen} /></Field>
          <Field label="Paid by"><PersonSelect name="paidBy" value={cur?.paidBy ?? me} /></Field>
          <Field label="Day"><input type="date" name="date" min="2027-01-01" max="2027-12-31" defaultValue={cur?.date ?? (today >= '2027-01-01' ? today : undefined)} /></Field>
        </div>
        <SplitPicker split={cur?.split} amounts={cur?.amounts} />
        <div className="row">
          <button className="btn btn-go">{cur ? 'Save changes' : 'Add expense'}</button>
          {cur && <button type="button" className="btn btn-danger" onClick={() => { void del('expense', cur.id, cur.title); onClose(); }}>Delete</button>}
        </div>
      </SaveForm>
    </Sheet>
  );
}

function SplitPicker({ split, amounts }: { split?: string[]; amounts?: Record<string, number> }) {
  const { trip } = useTrip();
  const { name } = usePeople();
  // Anyone since removed stays on an old expense, or its sums would change.
  const ids = [...new Set([...trip.person.map((p) => p.id), ...(split ?? [])])];
  const [on, setOn] = useState(split ?? trip.person.map((p) => p.id));
  const [exact, setExact] = useState(!!amounts);
  return (
    <fieldset className="field">
      <legend className="field-label">Who was it for?</legend>
      <div className="checks">
        {ids.map((id) => (
          <label key={id}>
            <input type="checkbox" name="split" value={id} checked={on.includes(id)} required={on.length === 0} onChange={() => setOn(on.includes(id) ? on.filter((x) => x !== id) : [...on, id])} />
            <span>{name(id)}</span>
          </label>
        ))}
      </div>
      <label className="tickbox"><input type="checkbox" name="exact" checked={exact} onChange={(e) => setExact(e.target.checked)} /> Different amounts each</label>
      {exact && on.map((id) => (
        <Field key={id} label={`${name(id)}, in yen`}><input type="number" inputMode="numeric" min={0} step={1} name={`amount-${id}`} defaultValue={amounts?.[id]} /></Field>
      ))}
    </fieldset>
  );
}
