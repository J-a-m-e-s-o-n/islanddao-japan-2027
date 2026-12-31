import { useEffect, useRef, useState } from 'react';
import { long, short, WD } from '../lib/dates.ts';
import { CATEGORIES, SLOTS, type Category, type Item } from '../lib/schema.ts';
import { dayTrouble, bestDays, byArea, nearby, doubleBooked, going, lastDay, move, photosOf, score, sortTime, toVote, votesFor } from '../lib/trip.ts';
import { changed, newId, upload, type Change } from './client.ts';
import { Gallery, Photo, photoId, PhotoPicker } from './Photos.tsx';
import { BookStay, Fit } from './Stays.tsx';
import { Deck } from './Swipe.tsx';
import { Badge, Badges, Field, Linked, PersonSelect, read, SaveForm, Sheet, useFormId, useNames, usePeople, useTrip, yen } from './ui.tsx';

type Idea = Item<'idea'>;
const VOTES = [
  { value: 'want', label: 'Keen' },
  { value: 'maybe', label: 'Maybe' },
  { value: 'pass', label: 'Pass' },
] as const;

export const cat = (k: Category) => CATEGORIES.find((c) => c.key === k)!;
export const mapsUrl = (i: Idea) =>
  `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent([i.title, i.area, 'Japan'].filter(Boolean).join(' '))}`;

/** Places to stay only matter to some people, so they have a page of their own. */
const KINDS = CATEGORIES.filter((c) => c.key !== 'stay');

const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);

export function VoteRow({ idea }: { idea: Idea }) {
  const { trip, me, put, del } = useTrip();
  const v = votesFor(trip, idea.id);
  if (idea.category === 'stay' && !trip.person.find((p) => p.id === me)?.sharing) {
    return (
      <div className="votes-ask">
        <Badges ids={v.want} />
        <button type="button" className="linkish" onClick={() => put('person', me!, { sharing: true })}>I want to share, so let me vote</button>
      </div>
    );
  }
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

export const facts = (i: Idea, dated = false, noArea = false) =>
  i.category === 'stay' ? [
    i.area, i.from && i.to && `${short(i.from)} to ${short(i.to)}`, i.yen && `${yen(i.yen)} in all`, i.sleeps && `Sleeps ${i.sleeps}`,
  ].filter(Boolean).join(' · ') :
  [!noArea && i.area, i.cost && '¥'.repeat(i.cost), !dated && i.slot && SLOTS.find((s) => s.key === i.slot)!.label, i.closed?.length && `Shut ${i.closed.map((d) => WD[d]).join(', ')}`].filter(Boolean).join(' · ');

export const statusOf = (i: Idea) =>
  i.bookedBy ? 'Booked' : i.needsBooking ? (i.bookBy ? `Book by ${long(i.bookBy).slice(4)}` : 'Needs booking') : '';

/** "Tue 9 Mar · 19:30", or a span for something that runs for days. */
export const whenOf = (i: Idea) =>
  i.date ? [long(i.date) + (i.until ? ` to ${long(i.until)}` : ''), i.time ?? (i.slot && SLOTS.find((s) => s.key === i.slot)!.label)].filter(Boolean).join(' · ') : '';

export default function Ideas() {
  const { trip, me, today, openIdea } = useTrip();
  const [adding, setAdding] = useState(false);
  const [category, setCategory] = useState<Category | null>(null);
  const [sort, setSort] = useState<'area' | 'keen' | 'new'>('area');
  const waiting = toVote(trip, me!, today).filter((i) => i.category !== 'stay');
  // Anything new to vote on comes first, one card at a time.
  const [show, setShow] = useState<'open' | 'vote' | 'planned'>(() => (location.hash === '#vote' || waiting.length > 0 ? 'vote' : 'open'));

  const shown = trip.idea
    .filter((i) => i.category !== 'stay')
    .filter((i) => (show === 'planned' ? !!i.date : show === 'vote' ? waiting.includes(i) : !i.date));
  const newest = (a: Idea, b: Idea) => b.createdAt.localeCompare(a.createdAt);
  const list = shown
    .filter((i) => !category || i.category === category)
    .sort((a, b) => (show === 'planned' ? Number(lastDay(a)! < today) - Number(lastDay(b)! < today) || (a.date! + sortTime(a)).localeCompare(b.date! + sortTime(b)) : (show === 'open' && sort === 'new' ? 0 : score(trip, b.id) - score(trip, a.id)) || newest(a, b)));
  const kind = KINDS.find((c) => c.key === category);

  return (
    <>
      <header className="page-head ideas-head">
        <h1>Ideas</h1>
        {show === 'open' && (
          <select aria-label="Sort by" value={sort} onChange={(e) => setSort(e.target.value as typeof sort)}>
            <option value="area">By area</option>
            <option value="keen">Most wanted</option>
            <option value="new">Newest</option>
          </select>
        )}
        <button type="button" className="btn btn-go" onClick={() => setAdding(true)}>Add an idea</button>
      </header>
      <div className="kinds" role="group" aria-label="Kind">
        {[{ key: null, label: 'All', glyph: '' }, ...KINDS].map((c) => {
          const n = shown.filter((i) => !c.key || i.category === c.key).length;
          return (
            <button key={c.label} type="button" aria-pressed={category === c.key} onClick={(e) => { setCategory(c.key); e.currentTarget.scrollIntoView({ block: 'nearest', inline: 'center' }); }}>
              {c.glyph && <span aria-hidden="true">{c.glyph}</span>}{c.label}{n > 0 && <small>{n}</small>}
            </button>
          );
        })}
      </div>
      <div className="filters">
        <fieldset className="seg" aria-label="Show">
          <button type="button" aria-pressed={show === 'open'} onClick={() => setShow('open')}>No day yet</button>
          <button type="button" aria-pressed={show === 'vote'} onClick={() => setShow('vote')}>Swipe{waiting.length > 0 && ` (${waiting.length})`}</button>
          <button type="button" aria-pressed={show === 'planned'} onClick={() => setShow('planned')}>Planned</button>
        </fieldset>
      </div>

      {show === 'vote' && trip.idea.some((i) => i.category !== 'stay') ? (
        <Deck key={category} list={list} more={shown.length - list.length} />
      ) : list.length === 0 ? (
        <p className="empty">
          {kind ? `Nothing under ${kind.label} ${show === 'planned' ? 'has a day' : 'here'} yet.` : show === 'planned' ? 'Nothing has a day yet. Open an idea to pick one.' : 'Add the first place you want to eat, see or do. Everyone can vote on it.'}
        </p>
      ) : (
        (show === 'open' && sort === 'area' ? byArea(list) : [{ area: '', ideas: list }]).map((g, _, all) => (
        <section key={g.area} className="area">
        {(g.area || all.length > 1) && <h2>{g.area || 'No area yet'} <small>{g.ideas.length}</small></h2>}
        <ul className="ideas">
          {g.ideas.map((i) => {
            const talk = trip.comment.filter((c) => c.idea === i.id).length;
            return (
              <li key={i.id} className="idea">
                <button type="button" className="idea-open" onClick={() => openIdea(i.id)}>
                  <span className="glyph" aria-hidden="true">{cat(i.category).glyph}{photosOf(trip, i.id)[0] && <Photo src={photosOf(trip, i.id)[0].src} lazy />}</span>
                  <span>
                    <b>{i.title}</b>
                    <small>{[whenOf(i), facts(i, !!i.date, show === 'open' && sort === 'area'), talk && `${talk} ${talk === 1 ? 'comment' : 'comments'}`].filter(Boolean).join(' · ') || cat(i.category).label}</small>
                  </span>
                  {statusOf(i) && <em className={i.bookedBy ? 'tag tag-ok' : 'tag'}>{statusOf(i)}</em>}
                </button>
                {i.category !== 'event' && <VoteRow idea={i} />}
              </li>
            );
          })}
        </ul>
        </section>
        ))
      )}
      {adding && <Sheet title="Add an idea" onClose={() => setAdding(false)}><IdeaForm start={category ?? undefined} onDone={() => setAdding(false)} /></Sheet>}
    </>
  );
}

export function IdeaForm({ idea: now, date, start = 'food', onDone }: { idea?: Idea; date?: string; start?: Category; onDone: () => void }) {
  // As it was when the form opened, whatever friends do to it meanwhile.
  const [idea] = useState(now);
  const formId = useFormId(idea?.id);
  const { trip, me, put, setToast } = useTrip();
  const [title, setTitle] = useState(idea?.title ?? '');
  const [book, setBook] = useState(!!idea?.needsBooking);
  const [kind, setKind] = useState<Category>(idea?.category ?? start);
  const bed = kind === 'stay';
  const areas = byArea(trip.idea).map((g) => g.area).filter(Boolean);
  /** `src` shows it. The ones off this device are sent when the idea is. */
  const [pictures, setPictures] = useState<{ src: string; blob?: Blob }[]>([]);
  const [shrinking, setShrinking] = useState(false);
  const sent = useRef(new Map<Blob, string>());
  const held = useRef(pictures);
  held.current = pictures;
  useEffect(() => () => held.current.forEach((x) => x.blob && URL.revokeObjectURL(x.src)), []);
  const drop = (src: string) => {
    if (src.startsWith('blob:')) URL.revokeObjectURL(src);
    setPictures((p) => p.filter((x) => x.src !== src));
  };
  const words = title.trim().toLowerCase();
  const twin = !idea && words.length > 3 && trip.idea.find((i) => i.title.toLowerCase().includes(words) || words.includes(i.title.toLowerCase()));

  return (
    <SaveForm
      onSave={async (f) => {
        const v = read(f, ['title', 'category', 'area', 'link', 'notes', 'cost', 'slot', 'bookBy', 'from', 'to', 'yen', 'sleeps']);
        if (v.from && v.to && v.to <= v.from) {
          setToast({ bad: true, text: 'Checkout has to be after check-in.' });
          return false;
        }
        const closed = new FormData(f).getAll('closed').map(Number);
        const change = {
          ...v,
          cost: v.cost ? Number(v.cost) : null,
          yen: v.yen ? Number(v.yen) : null,
          sleeps: v.sleeps ? Number(v.sleeps) : null,
          closed: closed.length ? closed : null,
          needsBooking: (book && !bed) || null,
          bookBy: book && !bed ? v.bookBy : null,
          ...(date ? { date } : {}),
        } as Change<'idea'>;
        const id = formId(v.title);
        // Pictures first: if one won't go, the form is still here to try again.
        const addresses: string[] = [];
        for (const { src, blob } of pictures) {
          try {
            if (blob && !sent.current.has(blob)) sent.current.set(blob, await upload(blob));
            addresses.push(blob ? sent.current.get(blob)! : src);
          } catch (e) {
            setToast({ bad: true, text: `Not added yet: a picture didn't upload. ${(e as Error).message} Try again, or take it off.` });
            return false;
          }
        }
        if (!(await put('idea', id, changed(idea, change)))) return false;
        for (const src of addresses) void put('photo', photoId(id, src), { idea: id, src });
        // Suggesting something counts as being keen on it. A place to stay can be
        // for the others, so there it's only if you're sharing.
        if (!idea && v.category !== 'event' && (!bed || trip.person.find((p) => p.id === me)?.sharing)) void put('vote', `${id}.${me}`, { idea: id, person: me!, value: 'want' });
        onDone();
        return true;
      }}
    >
      <Field label={bed ? 'What is it called?' : 'What is it?'}>
        <input name="title" required maxLength={120} value={title} onChange={(e) => setTitle(e.target.value)} autoFocus={!idea} />
      </Field>
      {twin && <p className="warn">Already on the list: {twin.title}</p>}
      {/* An idea that exists has its pictures in its own sheet. */}
      {!idea && (
        <div className="field">
          {pictures.length > 0 && <ul className="picked">{pictures.map(({ src }) => <li key={src}><Photo src={src} /><button type="button" aria-label="Remove this picture" onClick={() => drop(src)}>×</button></li>)}</ul>}
          <PhotoPicker
            onAdd={(src) => setPictures((p) => (p.some((x) => x.src === src) ? p : [...p, { src }]))}
            onHold={(blob) => setPictures((p) => [...p, { src: URL.createObjectURL(blob), blob }])}
            onBusy={setShrinking}
          />
        </div>
      )}
      <div className="row">
        {bed ? <input type="hidden" name="category" value="stay" /> : (
          <Field label="Kind">
            <select name="category" value={kind} onChange={(e) => setKind(e.target.value as Category)}>
              {KINDS.map((c) => <option key={c.key} value={c.key}>{c.glyph} {c.label}</option>)}
            </select>
          </Field>
        )}
        <Field label="Area"><input name="area" maxLength={80} placeholder="Shinjuku" defaultValue={idea?.area} list="areas" /></Field>
        {/* Picking the same words keeps places near each other together. */}
        <datalist id="areas">{areas.map((a) => <option key={a} value={a} />)}</datalist>
      </div>
      {bed && (
        <>
          <div className="row">
            <Field label="Check in"><input type="date" name="from" min="2027-01-01" max="2027-12-31" defaultValue={idea?.from} /></Field>
            <Field label="Check out"><input type="date" name="to" min="2027-01-01" max="2027-12-31" defaultValue={idea?.to} /></Field>
          </div>
          <div className="row">
            <Field label="Total, all nights (¥)"><input type="number" name="yen" inputMode="numeric" min={1} max={10_000_000} step={1} defaultValue={idea?.yen} /></Field>
            <Field label="Sleeps"><input type="number" name="sleeps" inputMode="numeric" min={1} max={30} step={1} defaultValue={idea?.sleeps} /></Field>
          </div>
        </>
      )}
      <Field label="Link"><input name="link" type="url" placeholder="https://" defaultValue={idea?.link} /></Field>
      <Field label="Why, or anything to know"><textarea name="notes" rows={3} maxLength={1000} defaultValue={idea?.notes} /></Field>
      {!bed && (<>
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
      </>)}
      <button className="btn btn-go" disabled={shrinking}>{shrinking ? 'Getting pictures ready…' : idea ? 'Save changes' : date ? `Add to ${long(date)}` : bed ? 'Add place' : 'Add idea'}</button>
    </SaveForm>
  );
}

export function IdeaSheet({ id, onClose }: { id: string; onClose: () => void }) {
  const { trip, me, today, put, del, setToast, openIdea } = useTrip();
  const { name } = usePeople();
  const names = useNames();
  const [editing, setEditing] = useState(false);
  const [picked, setPicked] = useState<string | null>(null);
  const idea = trip.idea.find((i) => i.id === id);
  if (!idea) return <Sheet title="Gone" onClose={onClose}><p>Someone deleted this. You can bring it back from Info → Deleted.</p></Sheet>;

  const bed = idea.category === 'stay';
  const near = nearby(trip, idea);
  const v = votesFor(trip, id);
  const who = going(trip, idea);
  const comments = trip.comment.filter((c) => c.idea === id);
  const days = idea.date ? [] : bestDays(trip, idea, today);
  const answer = (value: 'going' | 'out') => put('rsvp', `${id}.${me}`, { idea: id, person: me!, value, date: idea.date });
  const clash = doubleBooked(trip, idea, me!);
  const needs = trip.person.filter((p) => p.needs && !who.out.includes(p.id));

  /** Said while choosing a day as well as after, when it's still easy to fix. */
  const trouble = (day: string) => {
    const { shut, away } = dayTrouble(trip, idea, day);
    if (!shut && !away.length) return null;
    return <p className="warn" role="status">{[shut && `Shut on ${long(day)}.`, away.length > 0 && `${cap(names(away))} wanted this but won't be in town for it.`].filter(Boolean).join(' ')}</p>;
  };

  const setDay = async (date: string | null, time: string | null, until?: string | null) => {
    const { change, unbook } = move(idea, date, time);
    if (!(await put('idea', id, { ...change, ...(until === undefined ? {} : { until }) } as Change<'idea'>)) || !unbook) return;
    setToast({
      text: `The booking was for ${whenOf(idea)}, so it's marked as not booked. ${name(idea.bookedBy)} may need to change it.`,
      action: 'It moved too',
      undo: () => void put('idea', id, { bookedBy: idea.bookedBy, bookingNote: idea.bookingNote ?? null }),
    });
  };
  const share = async () => {
    const link = `${location.origin}/#${bed ? 'stays' : idea.date ? 'plan' : 'ideas'}/${id}`;
    const text = [idea.title, whenOf(idea), idea.area].filter(Boolean).join(' · ');
    try {
      if (navigator.share) return await navigator.share({ text, url: link });
      await navigator.clipboard.writeText(`${text}\n${link}`);
      setToast({ text: 'Copied. Paste it in the group chat.' });
    } catch (e) {
      if ((e as Error).name !== 'AbortError') setToast({ bad: true, text: `Couldn't copy. Here's the link: ${link}` });
    }
  };

  return (
    <Sheet title={idea.title} onClose={onClose}>
      {editing ? (
        <IdeaForm idea={idea} onDone={() => setEditing(false)} />
      ) : (
        <>
          <Gallery idea={idea} />
          {idea.date && <p className="sheet-when">{whenOf(idea)}{statusOf(idea) && <em className={idea.bookedBy ? 'tag tag-ok' : 'tag'}>{statusOf(idea)}</em>}</p>}
          {idea.date && trouble(idea.date)}
          <p className="facts">{[cat(idea.category).label, facts(idea, !!idea.date)].filter(Boolean).join(' · ')}</p>
          {bed && <p className="fit"><Fit idea={idea} /></p>}
          {idea.notes && <p className="notes"><Linked text={idea.notes} /></p>}
          <p className="links">
            {!bed && <a href={mapsUrl(idea)} target="_blank" rel="noopener noreferrer">Find on Google Maps</a>}
            {idea.link && <a href={idea.link} target="_blank" rel="noopener noreferrer">{bed ? 'See the listing' : 'Website'}</a>}
            <button type="button" className="linkish" onClick={share}>Share</button>
          </p>

          {idea.date && (
            <section>
              <h3>Who's coming</h3>
              <p className="coming">
                {who.going.length > 0 && <span><Badges ids={who.going} /> {names(who.going).replace(/^you/, 'You')}</span>}
                {who.unsure.length > 0 && <span className="quiet">Not sure yet: {names(who.unsure)}</span>}
                {who.out.length > 0 && <span className="quiet">Not coming: {names(who.out)}</span>}
              </p>
              <fieldset className="seg" aria-label="Are you coming?">
                <button type="button" aria-pressed={who.going.includes(me!)} onClick={() => answer('going')}>I'm in</button>
                <button type="button" aria-pressed={who.out.includes(me!)} onClick={() => answer('out')}>Not this one</button>
              </fieldset>
              {who.going.includes(me!) && clash.length > 0 && <p className="warn">You're also down for {clash.map((c) => `${c.title}${c.time ? ` at ${c.time}` : ''}`).join(' and ')}.</p>}
            </section>
          )}

          {idea.category !== 'event' && (
            <section>
              <h3>Votes</h3>
              <VoteRow idea={idea} />
              {v.waiting.length > 0 && <p className="quiet">Waiting for {names(v.waiting)}.</p>}
            </section>
          )}

          {near.length > 0 && (
            <section>
              <h3>Also in {idea.area!.split(',')[0].trim()}</h3>
              <ul className="fits">
                {near.map((o) => <li key={o.id}><button type="button" onClick={() => openIdea(o.id)}><b>{o.title}</b><Badges ids={votesFor(trip, o.id).want} /><small>{whenOf(o) || 'No day yet'}</small></button></li>)}
              </ul>
            </section>
          )}

          {bed ? <BookStay key={`${idea.from}${idea.to}${v.want.join()}`} idea={idea} /> : (<>
          <section>
            <h3>{idea.date ? 'On the calendar' : 'Pick a day'}</h3>
            {days.length > 0 && (
              <ul className="fits">
                {days.map((d) => (
                  <li key={d.date}>
                    <button type="button" onClick={() => setDay(d.date, idea.time ?? null)}>
                      <b>{long(d.date)}</b>
                      <Badges ids={d.here} /><Badges ids={d.maybe} faded />
                      <small>
                        {[d.clashes.length > 0 && `Clashes with ${d.clashes.join(', ')}`, d.missing.length > 0 && `${cap(names(d.missing))} would miss it`, d.maybe.length > 0 && `${cap(names(d.maybe))} might be here`, d.unknown.length > 0 && `No days yet from ${names(d.unknown)}`].filter(Boolean).join('. ') || 'Everyone who wants it is here'}
                      </small>
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {!idea.date && days.length === 0 && <p className="quiet">Suggestions appear once people set their days. You can still choose one.</p>}
            <form
              className="row"
              key={`${idea.date}${idea.time}${idea.until}`}
              onSubmit={(e) => {
                e.preventDefault();
                const d = read(e.currentTarget, ['date', 'time', 'until']);
                if (d.until && d.until < d.date) return setToast({ bad: true, text: 'The last day is before the first.' });
                void setDay(d.date, d.time, d.until === d.date ? null : d.until);
              }}
            >
              <Field label="Day"><input type="date" name="date" required min="2027-01-01" max="2027-12-31" defaultValue={idea.date} onChange={(e) => setPicked(e.target.value || null)} /></Field>
              <Field label="Time (Japan)"><input type="time" name="time" defaultValue={idea.time} /></Field>
              {(idea.category === 'event' || idea.until) && <Field label="Every day until"><input type="date" name="until" min="2027-01-01" max="2027-12-31" defaultValue={idea.until} /></Field>}
              <button className="btn">{idea.date ? 'Move' : 'Set day'}</button>
              {idea.date && <button type="button" className="btn btn-quiet" onClick={() => setDay(null, null)}>Take off calendar</button>}
            </form>
            {picked && picked !== idea.date && trouble(picked)}
          </section>

          <section>
            <h3>Booking</h3>
            {needs.length > 0 && <p className="needs">{needs.map((p) => <span key={p.id}><b>{p.name}:</b> {p.needs}</span>)}</p>}
            {!idea.bookedBy && (
              <p>
                {idea.booker ? `${idea.booker === me ? 'You said you' : `${name(idea.booker)} said they`}'ll book this.` : idea.needsBooking || idea.bookBy ? 'Needs booking, and nobody has said they will do it.' : 'Not marked as needing a booking.'}{' '}
                {idea.booker === me
                  ? <button type="button" className="linkish" onClick={() => put('idea', id, { booker: null })}>I can't after all</button>
                  : <button type="button" className="linkish" onClick={() => put('idea', id, { booker: me!, needsBooking: true })}>I'll book it</button>}
              </p>
            )}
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
          </>)}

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
              onSubmit={async (e) => {
                e.preventDefault();
                const form = e.currentTarget;
                const { text } = read(form, ['text']);
                if (text && (await put('comment', newId(), { idea: id, person: me!, text }))) form.reset();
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
