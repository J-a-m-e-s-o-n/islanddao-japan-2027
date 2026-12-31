/** Where everyone's staying, and finding a place together for whoever wants to. */
import { useState } from 'react';
import { addDays, long, runs } from '../lib/dates.ts';
import type { Item } from '../lib/schema.ts';
import { bookingOf, hasSetDays, photosOf, score, sharers, stayFit, toVote, votesFor } from '../lib/trip.ts';
import type { Change } from './client.ts';
import { facts, IdeaForm, VoteRow } from './Ideas.tsx';
import { Editor } from './Info.tsx';
import { Photo } from './Photos.tsx';
import { Deck } from './Swipe.tsx';
import { Badge, Badges, Field, Linked, read, SaveForm, Sheet, useNames, usePeople, useTrip, yen } from './ui.tsx';

type Idea = Item<'idea'>;

/** Airbnb's own search, filled in with how many people and which nights. */
const search = (people: number, nights: string[], out: string) =>
  `https://www.airbnb.com/s/Tokyo--Japan/homes?${new URLSearchParams({ checkin: nights[0], checkout: out, adults: String(people) })}`;

/** Tapping what you already said takes it back. */
function OptIn() {
  const { trip, me, put } = useTrip();
  const mine = trip.person.find((p) => p.id === me)?.sharing;
  const say = (v: boolean) => put('person', me!, { sharing: mine === v ? null : v });
  return (
    <fieldset className="seg" aria-label="Do you want to share a place?">
      <button type="button" aria-pressed={mine === true} onClick={() => say(true)}>I want to share</button>
      <button type="button" aria-pressed={mine === false} onClick={() => say(false)}>I'm sorted</button>
    </fieldset>
  );
}

export default function Stays() {
  const { trip, me, today, put, del } = useTrip();
  const { name } = usePeople();
  const names = useNames();
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<{ id?: string } | null>(null);
  const [swiping, setSwiping] = useState(false);
  const mine = trip.person.find((p) => p.id === me)?.sharing;
  const inOnIt = sharers(trip, today);
  const sorted = trip.person.filter((p) => p.sharing === false).map((p) => p.id);
  const unsaid = trip.person.filter((p) => p.sharing === undefined).map((p) => p.id);
  const nights = [...new Set(inOnIt.flatMap((p) => p.nights))].sort();
  const places = trip.idea
    .filter((i) => i.category === 'stay' && !bookingOf(trip, i.id))
    .sort((a, b) => score(trip, b.id) - score(trip, a.id) || b.createdAt.localeCompare(a.createdAt));
  const waiting = toVote(trip, me!, today).filter((i) => i.category === 'stay');

  const list = places.length === 0 ? (
    <p className="empty">Nothing suggested yet. Found a place you like? Add its link, dates and price, and everyone sharing can vote.</p>
  ) : (
    <ul className="ideas">{places.map((i) => <Place key={i.id} idea={i} />)}</ul>
  );

  return (
    <>
      <header className="page-head"><h1>Stays</h1></header>
      <div className="cols">
        <section className="panel">
          <h2>Where we're staying</h2>
          <ul className="plain">
            {trip.stay.slice().sort((a, b) => a.from.localeCompare(b.from)).map((s) => (
              <li key={s.id} className="line-item">
                <span><b>{s.link ? <a href={s.link} target="_blank" rel="noopener noreferrer">{s.name}</a> : s.name}</b><small>{[s.area, `${long(s.from)} to ${long(s.to)}`].filter(Boolean).join(' · ')}</small>{s.notes && <small><Linked text={s.notes} /></small>}{s.people && <Badges ids={s.people} />}</span>
                <button type="button" className="linkish" aria-label={`Edit ${s.name}`} onClick={() => setEditing({ id: s.id })}>Edit</button>
              </li>
            ))}
          </ul>
          {trip.stay.length === 0 && <p className="quiet">Nowhere booked yet. If you have a place, add it so everyone knows where to meet.</p>}
          <button type="button" className="btn" onClick={() => setEditing({})}>Add a booked place</button>
        </section>

        <section className="panel">
          <h2>Want to share a place?</h2>
          <p className="quiet">{mine === false ? "You're sorted, so you won't be asked about places or beds." : 'For anyone without one yet. If you\'re in, you vote on the suggestions and count towards the split.'}</p>
          <OptIn />
          {inOnIt.length > 0 && (
            <ul className="plain">
              {inOnIt.map((p) => (
                <li key={p.id} className="line-item">
                  <Badge id={p.id} />
                  <span>{name(p.id)}<small>{p.nights.length ? `Needs ${runs(p.nights)} (${p.nights.length} ${p.nights.length === 1 ? 'night' : 'nights'})` : hasSetDays(trip, p.id) ? 'Has a bed every night' : "Hasn't set their days yet"}</small></span>
                </li>
              ))}
            </ul>
          )}
          {sorted.length > 0 && <p className="quiet">Sorted already: {names(sorted)}.</p>}
          {unsaid.length > 0 && <p className="quiet">Haven't said: {names(unsaid)}.</p>}
          {nights.length > 0 && mine !== false && (
            <p><a href={search(inOnIt.filter((p) => p.nights.length).length, nights, addDays(nights.at(-1)!, 1))} target="_blank" rel="noopener noreferrer">Search Airbnb for these nights</a></p>
          )}
        </section>
      </div>

      {mine === false ? (
        places.length > 0 && <details className="others"><summary>Places the others are looking at ({places.length})</summary>{list}</details>
      ) : (
        <>
          <header className="page-head ideas-head">
            <h2>Suggestions</h2>
            <button type="button" className="btn btn-go" onClick={() => setAdding(true)}>Suggest a place</button>
          </header>
          {(waiting.length > 0 || swiping) && (
            <div className="filters">
              <fieldset className="seg" aria-label="Show">
                <button type="button" aria-pressed={!swiping} onClick={() => setSwiping(false)}>Compare</button>
                <button type="button" aria-pressed={swiping} onClick={() => setSwiping(true)}>Swipe{waiting.length > 0 && ` (${waiting.length})`}</button>
              </fieldset>
            </div>
          )}
          {swiping ? <Deck list={waiting.sort((a, b) => places.indexOf(a) - places.indexOf(b))} stays /> : list}
        </>
      )}
      {adding && <Sheet title="Suggest a place" onClose={() => setAdding(false)}><IdeaForm start="stay" onDone={() => setAdding(false)} /></Sheet>}
      {editing && <Editor key={editing.id} kind="stay" id={editing.id} onDone={() => setEditing(null)} put={put} del={del} />}
    </>
  );
}

function Place({ idea }: { idea: Idea }) {
  const { trip, openIdea } = useTrip();
  const photo = photosOf(trip, idea.id)[0];
  return (
    <li className="idea">
      <button type="button" className="idea-open" onClick={() => openIdea(idea.id)}>
        <span className="glyph" aria-hidden="true">🏠{photo && <Photo src={photo.src} lazy />}</span>
        <span><b>{idea.title}</b><small>{facts(idea) || 'No dates or price yet'}</small><Fit idea={idea} /></span>
      </button>
      <VoteRow idea={idea} />
    </li>
  );
}

/** What it costs each, and who it wouldn't quite work for. */
export function Fit({ idea }: { idea: Idea }) {
  const { trip } = useTrip();
  const names = useNames();
  const fit = stayFit(trip, idea);
  const booked = bookingOf(trip, idea.id);
  const keen = votesFor(trip, idea.id).want;
  return (
    <>
      {fit.each > 0 && <small><b className="each">{yen(fit.each)}</b> {fit.split === 1 ? 'a night for one person' : `each a night if ${fit.split} share`}</small>}
      {!booked && fit.full && <small className="warn">Sleeps {idea.sleeps}, but {keen.length} are keen</small>}
      {!booked && fit.short.map((p) => <small key={p.id} className="warn">{names([p.id]).replace(/^you$/, 'You')} would still need {runs(p.nights)}</small>)}
    </>
  );
}

/** Turns a suggestion into where people are sleeping. */
export function BookStay({ idea }: { idea: Idea }) {
  const { trip, items, put, del, restore, go, setToast } = useTrip();
  const names = useNames();
  const booked = bookingOf(trip, idea.id);
  const keen = votesFor(trip, idea.id).want;
  if (booked) {
    return (
      <section>
        <h3>Booked</h3>
        <p>{long(booked.from)} to {long(booked.to)}, for {booked.people?.length ? names(booked.people) : 'everyone'}.</p>
        <p className="btns">
          <button type="button" className="btn" onClick={() => go('stays')}>Change it</button>
          <button type="button" className="linkish" onClick={() => del('stay', idea.id, 'the booking')}>It's not booked after all</button>
        </p>
      </section>
    );
  }
  return (
    <section>
      <h3>Booked it?</h3>
      <p className="quiet">This puts it under “Where we're staying” for the people you tick.</p>
      <SaveForm
        onSave={async (f) => {
          const { from, to } = read(f, ['from', 'to']);
          const people = new FormData(f).getAll('people').map(String);
          const no = (text: string) => (setToast({ bad: true, text }), false);
          if (to <= from) return no('Checkout has to be after check-in.');
          if (!people.length) return no("Tick who's staying there.");
          // Marked as booked before, then taken back.
          if (items.some((i) => i.kind === 'stay' && i.id === idea.id && i.deletedAt)) await restore('stay', idea.id);
          await put('stay', idea.id, { name: idea.title, from, to, people, area: idea.area ?? null, link: idea.link ?? null } as Change<'stay'>);
          return false;
        }}
      >
        <div className="row">
          <Field label="Check in"><input type="date" name="from" required min="2027-01-01" max="2027-12-31" defaultValue={idea.from} /></Field>
          <Field label="Check out"><input type="date" name="to" required min="2027-01-01" max="2027-12-31" defaultValue={idea.to} /></Field>
        </div>
        <fieldset className="field">
          <legend className="field-label">Who's staying</legend>
          <div className="checks">{trip.person.map((p) => <label key={p.id}><input type="checkbox" name="people" value={p.id} defaultChecked={keen.includes(p.id)} /><span>{p.name}</span></label>)}</div>
        </fieldset>
        <button className="btn">Mark as booked</button>
      </SaveForm>
    </section>
  );
}
