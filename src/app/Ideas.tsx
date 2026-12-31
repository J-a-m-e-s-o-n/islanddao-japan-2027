import { useState } from 'react';
import { long, WD } from '../lib/dates.ts';
import { CATEGORIES, SLOTS, type Category, type Item } from '../lib/schema.ts';
import { bestDays, going, score, votesFor } from '../lib/trip.ts';
import { newId, type Change } from './client.ts';
import { Badge, Badges, Field, Linked, PersonSelect, read, Sheet, useNames, usePeople, useTrip } from './ui.tsx';

type Idea = Item<'idea'>;
const VOTES = [
  { value: 'want', label: 'Keen' },
  { value: 'maybe', label: 'Maybe' },
  { value: 'pass', label: 'Pass' },
] as const;

const cat = (k: Category) => CATEGORIES.find((c) => c.key === k)!;
export const mapsUrl = (i: Idea) =>
  `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent([i.title, i.area, 'Japan'].filter(Boolean).join(' '))}`;

export function VoteRow({ idea }: { idea: Idea }) {
  const { trip, me, put, del } = useTrip();
  const v = votesFor(trip, idea.id);
  return (
    <div className="votes" role="group" aria-label={`Your vote on ${idea.title}`}>
      {VOTES.map(({ value, label }) => {
        const mine = v[value].includes(me!);
        const id = `${idea.id}.${me}`;
        return (
          <button key={value} type="button" aria-pressed={mine} onClick={() => (mine ? del('vote', id) : put('vote', id, { idea: idea.id, person: me!, value }))}>
            {label}
            <Badges ids={v[value]} faded={value === 'pass'} />
          </button>
        );
      })}
    </div>
  );
}

const facts = (i: Idea) =>
  [i.area, i.cost && '¥'.repeat(i.cost), i.slot && SLOTS.find((s) => s.key === i.slot)!.label, i.closed?.length && `Shut ${i.closed.map((d) => WD[d]).join(', ')}`].filter(Boolean).join(' · ');

export const statusOf = (i: Idea) =>
  i.bookedBy ? 'Booked' : i.needsBooking ? (i.bookBy ? `Book by ${long(i.bookBy).slice(4)}` : 'Needs booking') : '';

export default function Ideas() {
  const { trip, me, openIdea } = useTrip();
  const [adding, setAdding] = useState(false);
  const [category, setCategory] = useState<Category | null>(null);
  const [show, setShow] = useState<'open' | 'vote' | 'planned'>('open');
  const waiting = trip.idea.filter((i) => i.category !== 'event' && votesFor(trip, i.id).waiting.includes(me!));

  const list = trip.idea
    .filter((i) => (show === 'planned' ? !!i.date : show === 'vote' ? waiting.includes(i) : !i.date))
    .filter((i) => !category || i.category === category)
    .sort((a, b) => (show === 'planned' ? a.date!.localeCompare(b.date!) : score(trip, b.id) - score(trip, a.id) || b.createdAt.localeCompare(a.createdAt)));
  const used = CATEGORIES.filter((c) => trip.idea.some((i) => i.category === c.key));

  return (
    <>
      <header className="page-head">
        <h1>Ideas</h1>
        <button type="button" className="btn btn-go" onClick={() => setAdding(true)}>Add an idea</button>
      </header>
      <div className="filters">
        <fieldset className="seg" aria-label="Show">
          <button type="button" aria-pressed={show === 'open'} onClick={() => setShow('open')}>No day yet</button>
          <button type="button" aria-pressed={show === 'vote'} onClick={() => setShow('vote')}>Needs my vote{waiting.length > 0 && ` (${waiting.length})`}</button>
          <button type="button" aria-pressed={show === 'planned'} onClick={() => setShow('planned')}>On the calendar</button>
        </fieldset>
        {used.length > 1 && (
          <select aria-label="Category" value={category ?? ''} onChange={(e) => setCategory((e.target.value || null) as Category | null)}>
            <option value="">All kinds</option>
            {used.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
          </select>
        )}
      </div>

      {list.length === 0 ? (
        <p className="empty">
          {show === 'vote' ? "You've voted on everything." : show === 'planned' ? 'Nothing has a day yet. Open an idea to pick one.' : trip.idea.length ? 'Nothing here with that filter.' : 'Add the first place you want to eat, see or do. Everyone can vote on it.'}
        </p>
      ) : (
        <ul className="ideas">
          {list.map((i) => {
            const talk = trip.comment.filter((c) => c.idea === i.id).length;
            return (
              <li key={i.id} className="idea">
                <button type="button" className="idea-open" onClick={() => openIdea(i.id)}>
                  <span className="glyph" aria-hidden="true">{cat(i.category).glyph}</span>
                  <span>
                    <b>{i.title}</b>
                    <small>{[i.date && long(i.date) + (i.time ? ` ${i.time}` : ''), facts(i), talk && `${talk} ${talk === 1 ? 'comment' : 'comments'}`].filter(Boolean).join(' · ') || cat(i.category).label}</small>
                  </span>
                  {statusOf(i) && <em className={i.bookedBy ? 'tag tag-ok' : 'tag'}>{statusOf(i)}</em>}
                </button>
                {i.category !== 'event' && <VoteRow idea={i} />}
              </li>
            );
          })}
        </ul>
      )}
      {adding && <Sheet title="Add an idea" onClose={() => setAdding(false)}><IdeaForm onDone={() => setAdding(false)} /></Sheet>}
    </>
  );
}

export function IdeaForm({ idea, date, onDone }: { idea?: Idea; date?: string; onDone: () => void }) {
  const { trip, me, put } = useTrip();
  const [title, setTitle] = useState(idea?.title ?? '');
  const [book, setBook] = useState(!!idea?.needsBooking);
  const words = title.trim().toLowerCase();
  const twin = !idea && words.length > 3 && trip.idea.find((i) => i.title.toLowerCase().includes(words) || words.includes(i.title.toLowerCase()));

  return (
    <form
      className="form"
      onSubmit={async (e) => {
        e.preventDefault();
        const f = e.currentTarget;
        const v = read(f, ['title', 'category', 'area', 'link', 'notes', 'cost', 'slot', 'bookBy']);
        const closed = new FormData(f).getAll('closed').map(Number);
        const change = {
          ...v,
          cost: v.cost ? Number(v.cost) : null,
          closed: closed.length ? closed : null,
          needsBooking: book || null,
          bookBy: book ? v.bookBy : null,
          ...(date ? { date } : {}),
        } as Change<'idea'>;
        const id = idea?.id ?? newId(v.title);
        onDone();
        // Suggesting something counts as being keen on it.
        if ((await put('idea', id, change)) && !idea && v.category !== 'event') {
          await put('vote', `${id}.${me}`, { idea: id, person: me!, value: 'want' });
        }
      }}
    >
      <Field label="What is it?">
        <input name="title" required maxLength={120} value={title} onChange={(e) => setTitle(e.target.value)} autoFocus={!idea} />
      </Field>
      {twin && <p className="warn">Already on the list: {twin.title}</p>}
      <div className="row">
        <Field label="Kind">
          <select name="category" defaultValue={idea?.category ?? 'food'}>
            {CATEGORIES.map((c) => <option key={c.key} value={c.key}>{c.glyph} {c.label}</option>)}
          </select>
        </Field>
        <Field label="Area"><input name="area" maxLength={80} placeholder="Shinjuku" defaultValue={idea?.area} /></Field>
      </div>
      <Field label="Link"><input name="link" type="url" placeholder="https://" defaultValue={idea?.link} /></Field>
      <Field label="Why, or anything to know"><textarea name="notes" rows={3} maxLength={1000} defaultValue={idea?.notes} /></Field>
      <div className="row">
        <Field label="Best time">
          <select name="slot" defaultValue={idea?.slot ?? ''}>
            <option value="">Any time</option>
            {SLOTS.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
          </select>
        </Field>
        <Field label="Cost each">
          <select name="cost" defaultValue={idea?.cost ?? ''}>
            <option value="">Not sure</option>
            <option value="1">¥ Cheap</option><option value="2">¥¥ Fair</option><option value="3">¥¥¥ Pricey</option><option value="4">¥¥¥¥ Splurge</option>
          </select>
        </Field>
      </div>
      <fieldset className="field">
        <legend className="field-label">Shut on</legend>
        <div className="checks">
          {[1, 2, 3, 4, 5, 6, 0].map((d) => (
            <label key={d}><input type="checkbox" name="closed" value={d} defaultChecked={idea?.closed?.includes(d)} /><span>{WD[d]}</span></label>
          ))}
        </div>
      </fieldset>
      <label className="tickbox"><input type="checkbox" checked={book} onChange={(e) => setBook(e.target.checked)} /> Needs booking ahead</label>
      {book && <Field label="Book by" hint="It turns up under “Waiting on you” a week before."><input type="date" name="bookBy" defaultValue={idea?.bookBy} /></Field>}
      <button className="btn btn-go">{idea ? 'Save changes' : date ? `Add to ${long(date)}` : 'Add idea'}</button>
    </form>
  );
}

export function IdeaSheet({ id, onClose }: { id: string; onClose: () => void }) {
  const { trip, me, today, put, del } = useTrip();
  const { name } = usePeople();
  const names = useNames();
  const [editing, setEditing] = useState(false);
  const idea = trip.idea.find((i) => i.id === id);
  if (!idea) return <Sheet title="Gone" onClose={onClose}><p>Someone deleted this. You can restore it from Info → Activity.</p></Sheet>;

  const v = votesFor(trip, id);
  const who = going(trip, idea);
  const comments = trip.comment.filter((c) => c.idea === id);
  const days = idea.date ? [] : bestDays(trip, idea, today);
  const mine = trip.rsvp.find((r) => r.id === `${id}.${me}`)?.value;

  return (
    <Sheet title={idea.title} onClose={onClose}>
      {editing ? (
        <IdeaForm idea={idea} onDone={() => setEditing(false)} />
      ) : (
        <>
          <p className="facts">{[cat(idea.category).label, facts(idea)].filter(Boolean).join(' · ')}</p>
          {idea.notes && <p className="notes"><Linked text={idea.notes} /></p>}
          <p className="links">
            <a href={mapsUrl(idea)} target="_blank" rel="noopener noreferrer">Find on Google Maps</a>
            {idea.link && <a href={idea.link} target="_blank" rel="noopener noreferrer">Website</a>}
          </p>

          {idea.category !== 'event' && (
            <section>
              <h3>Votes</h3>
              <VoteRow idea={idea} />
              {v.waiting.length > 0 && <p className="quiet">Waiting for {names(v.waiting)}.</p>}
            </section>
          )}

          <section>
            <h3>{idea.date ? 'On the calendar' : 'Pick a day'}</h3>
            {days.length > 0 && (
              <ul className="fits">
                {days.map((d) => (
                  <li key={d.date}>
                    <button type="button" onClick={() => put('idea', id, { date: d.date })}>
                      <b>{long(d.date)}</b>
                      <Badges ids={d.here} /><Badges ids={d.maybe} faded />
                      <small>
                        {d.clashes.length > 0 ? `Clashes with ${d.clashes.join(', ')}` : d.missing.length > 0 ? `${names(d.missing)} would miss it` : d.maybe.length > 0 ? `${names(d.maybe)} might be here` : 'Everyone who wants it is here'}
                      </small>
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {!idea.date && days.length === 0 && <p className="quiet">Suggestions appear once people set their days. You can still choose one.</p>}
            <form
              className="row"
              key={`${idea.date}${idea.time}`}
              onSubmit={(e) => {
                e.preventDefault();
                const d = read(e.currentTarget, ['date', 'time']);
                if (d.date) void put('idea', id, d as Change<'idea'>);
              }}
            >
              <Field label="Day"><input type="date" name="date" required min="2027-01-01" max="2027-12-31" defaultValue={idea.date} /></Field>
              <Field label="Time (Japan)"><input type="time" name="time" defaultValue={idea.time} /></Field>
              <button className="btn">{idea.date ? 'Move' : 'Set day'}</button>
              {idea.date && <button type="button" className="btn btn-quiet" onClick={() => put('idea', id, { date: null, time: null })}>Take off calendar</button>}
            </form>
          </section>

          {idea.date && (
            <section>
              <h3>Who's coming</h3>
              <p className="coming">
                {who.going.length > 0 && <span><Badges ids={who.going} /> {names(who.going).replace(/^you/, 'You')}</span>}
                {who.unsure.length > 0 && <span className="quiet">Not sure yet: {names(who.unsure)}</span>}
                {who.out.length > 0 && <span className="quiet">Not coming: {names(who.out)}</span>}
              </p>
              <fieldset className="seg" aria-label="Are you coming?">
                <button type="button" aria-pressed={mine === 'going' || (!mine && who.going.includes(me!))} onClick={() => put('rsvp', `${id}.${me}`, { idea: id, person: me!, value: 'going' })}>I'm in</button>
                <button type="button" aria-pressed={mine === 'out' || (!mine && who.out.includes(me!))} onClick={() => put('rsvp', `${id}.${me}`, { idea: id, person: me!, value: 'out' })}>Not this one</button>
              </fieldset>
            </section>
          )}

          <section>
            <h3>Booking</h3>
            {idea.bookedBy ? (
              <p>Booked by {name(idea.bookedBy)}. {idea.bookingNote} <button type="button" className="linkish" onClick={() => put('idea', id, { bookedBy: null, bookingNote: null })}>Undo booking</button></p>
            ) : (
              <form
                className="row"
                onSubmit={(e) => {
                  e.preventDefault();
                  const b = read(e.currentTarget, ['bookedBy', 'bookingNote']);
                  void put('idea', id, b as Change<'idea'>);
                }}
              >
                <Field label="Booked by"><PersonSelect name="bookedBy" value={me} /></Field>
                <Field label="Details"><input name="bookingNote" maxLength={300} placeholder="Table for 4 under Sam" /></Field>
                <button className="btn">Mark as booked</button>
              </form>
            )}
          </section>

          <section>
            <h3>Comments</h3>
            <ul className="talk">
              {comments.map((c) => (
                <li key={c.id}>
                  <Badge id={c.person} />
                  <p><b>{name(c.person)}</b> <Linked text={c.text} /></p>
                  {c.person === me && <button type="button" className="linkish" onClick={() => del('comment', c.id, 'your comment')}>Delete</button>}
                </li>
              ))}
            </ul>
            <form
              className="row"
              onSubmit={(e) => {
                e.preventDefault();
                const { text } = read(e.currentTarget, ['text']);
                if (!text) return;
                e.currentTarget.reset();
                void put('comment', newId(), { idea: id, person: me!, text });
              }}
            >
              <Field label="Add a comment"><input name="text" maxLength={500} required /></Field>
              <button className="btn">Post</button>
            </form>
          </section>

          <footer className="sheet-foot">
            <button type="button" className="btn" onClick={() => setEditing(true)}>Edit</button>
            <button type="button" className="btn btn-danger" onClick={() => { onClose(); void del('idea', id, idea.title); }}>Delete</button>
          </footer>
        </>
      )}
    </Sheet>
  );
}
