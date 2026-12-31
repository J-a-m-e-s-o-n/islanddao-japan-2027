/** Finding somewhere to stay together: who's in, and the places to choose from. */
import { addDays, long, runs } from '../lib/dates.ts';
import type { Item } from '../lib/schema.ts';
import { bookingOf, hasSetDays, photosOf, score, sharers, stayFit, votesFor } from '../lib/trip.ts';
import type { Change } from './client.ts';
import { facts, VoteRow } from './Ideas.tsx';
import { Photo } from './Photos.tsx';
import { Badge, Field, read, SaveForm, useNames, usePeople, useTrip, yen } from './ui.tsx';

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

export default function Stays({ onAdd }: { onAdd: () => void }) {
  const { trip, today, openIdea, go } = useTrip();
  const { name } = usePeople();
  const names = useNames();
  const inOnIt = sharers(trip, today);
  const sorted = trip.person.filter((p) => p.sharing === false).map((p) => p.id);
  const unsaid = trip.person.filter((p) => p.sharing === undefined).map((p) => p.id);
  const nights = [...new Set(inOnIt.flatMap((p) => p.nights))].sort();
  const places = trip.idea
    .filter((i) => i.category === 'stay')
    .sort((a, b) => Number(!!bookingOf(trip, b.id)) - Number(!!bookingOf(trip, a.id)) || score(trip, b.id) - score(trip, a.id) || b.createdAt.localeCompare(a.createdAt));

  return (
    <>
      <section className="panel">
        <h2>Who's sharing?</h2>
        <p className="quiet">For anyone without a place yet. If you're in, you vote on the places below and count towards the split.</p>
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
        {nights.length > 0 && (
          <p><a href={search(inOnIt.filter((p) => p.nights.length).length, nights, addDays(nights.at(-1)!, 1))} target="_blank" rel="noopener noreferrer">Search Airbnb for these nights</a></p>
        )}
      </section>

      {places.length === 0 ? (
        <p className="empty">No places yet. Found one you like? Add its link, dates and price, and everyone sharing can vote. <button type="button" className="linkish" onClick={onAdd}>Add a place</button></p>
      ) : (
        <ul className="ideas">
          {places.map((i) => {
            const booked = bookingOf(trip, i.id);
            const photo = photosOf(trip, i.id)[0];
            return (
              <li key={i.id} className="idea">
                <button type="button" className="idea-open" onClick={() => openIdea(i.id)}>
                  <span className="glyph" aria-hidden="true">🏠{photo && <Photo src={photo.src} lazy />}</span>
                  <span><b>{i.title}</b><small>{facts(i) || 'No dates or price yet'}</small><Fit idea={i} /></span>
                  {booked && <em className="tag tag-ok">Booked</em>}
                </button>
                {!booked && <VoteRow idea={i} />}
              </li>
            );
          })}
        </ul>
      )}
      {trip.stay.length > 0 && <p className="quiet">Already booked places are in <button type="button" className="linkish" onClick={() => go('info')}>Info</button>.</p>}
    </>
  );
}

/** What it costs each, and who it wouldn't quite work for. */
export function Fit({ idea }: { idea: Idea }) {
  const { trip } = useTrip();
  const { name } = usePeople();
  const names = useNames();
  const fit = stayFit(trip, idea);
  const booked = bookingOf(trip, idea.id);
  const keen = votesFor(trip, idea.id).want;
  return (
    <>
      {fit.each > 0 && <small><b className="each">{yen(fit.each)}</b> {fit.split === 1 ? 'a night for one person' : `each a night if ${fit.split} share`}</small>}
      {!booked && fit.full && <small className="warn">Sleeps {idea.sleeps}, but {keen.length} are keen</small>}
      {!booked && fit.short.map((p) => <small key={p.id} className="warn">{names([p.id]).replace(/^you$/, 'You')} would still need {runs(p.nights)}</small>)}
      {booked?.people && <small>For {booked.people.map(name).join(', ')}</small>}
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
          <button type="button" className="btn" onClick={() => go('info')}>Change it in Info</button>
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
