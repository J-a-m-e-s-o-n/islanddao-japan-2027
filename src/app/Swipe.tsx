/**
 * One idea at a time: right for keen, left for pass. It saves the same votes as
 * the buttons in the list, so nobody has to swipe if they'd rather not.
 */
import { useEffect, useRef, useState } from 'react';
import type { Item } from '../lib/schema.ts';
import { matches, photosOf, votesFor } from '../lib/trip.ts';
import { cat, facts, statusOf, whenOf } from './Ideas.tsx';
import { Photo } from './Photos.tsx';
import { Badges, useNames, usePeople, useTrip } from './ui.tsx';

type Idea = Item<'idea'>;
type Value = 'want' | 'maybe' | 'pass';
/** How far a card has to go to count, and how fast a short flick has to be. */
const FAR = 90;
const FAST = 0.5;

/** `more` is how many are waiting that a filter is hiding. */
export function Deck({ list, more }: { list: Idea[]; more: number }) {
  const { trip, me, put, del, openIdea, sheets } = useTrip();
  const names = useNames();
  const [last, setLast] = useState<{ idea: Idea; value: Value } | null>(null);
  const [leaving, setLeaving] = useState<{ idea: Idea; value: Value; from: number; shot: number } | null>(null);
  /** What just happened is laid over the next card, so it gets out of the way. */
  const [said, setSaid] = useState(false);

  // Friends' votes reorder the list. The card you're looking at stays put.
  const showing = useRef<string | undefined>(undefined);
  const top = list.find((i) => i.id === showing.current) ?? list[0];
  showing.current = top?.id;
  const next = list.find((i) => i !== top);

  const vote = async (value: Value, from = 0, shot = 0) => {
    if (!top) return;
    setLeaving({ idea: top, value, from, shot });
    setLast({ idea: top, value });
    setSaid(true);
    // If it doesn't save, the card comes back by itself and a message says why.
    if (!(await put('vote', `${top.id}.${me}`, { idea: top.id, person: me!, value }))) {
      setLast((l) => (l?.idea.id === top.id ? null : l));
    }
  };
  const undo = () => {
    if (!last) return;
    showing.current = last.idea.id;
    setLeaving(null);
    setLast(null);
    setSaid(false);
    void del('vote', `${last.idea.id}.${me}`);
  };

  const keys = useRef(vote);
  keys.current = vote;
  useEffect(() => {
    if (sheets > 0) return;
    const press = (e: KeyboardEvent) => {
      if (e.repeat || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || (e.target as HTMLElement).closest('input, select, textarea')) return;
      if (e.key === 'ArrowRight') void keys.current('want');
      if (e.key === 'ArrowLeft') void keys.current('pass');
    };
    addEventListener('keydown', press);
    return () => removeEventListener('keydown', press);
  }, [sheets]);

  const others = last?.value === 'want' ? votesFor(trip, last.idea.id).want.filter((p) => p !== me) : [];
  const waiting = last ? votesFor(trip, last.idea.id).waiting.filter((p) => p !== me) : [];
  const both = matches(trip, me!);
  useEffect(() => {
    if (!said) return;
    const timer = setTimeout(() => setSaid(false), others.length ? 9000 : 3500);
    return () => clearTimeout(timer);
  }, [said, last, others.length > 0]);

  return (
    <div className="deck">
      <div className="deck-cards">
        {next && <div className="card card-next" inert aria-hidden="true"><Face idea={next} shot={0} /></div>}
        {top ? (
          <Card key={top.id} idea={top} onVote={vote} />
        ) : (
          <div className="card card-done">
            <h2>{more ? "That's all of this kind" : "That's all of them"}</h2>
            <p className="quiet">{more ? `${more} more to swipe under “All kinds”.` : 'New ideas turn up here when someone adds one.'}</p>
          </div>
        )}
        {leaving && (
          <div key={leaving.idea.id} className={`card card-leaving card-${leaving.value}`} style={{ '--from': `${leaving.from}px` } as React.CSSProperties} aria-hidden="true" inert onAnimationEnd={() => setLeaving(null)}>
            <Face idea={leaving.idea} shot={leaving.shot} />
            <Stamp dx={leaving.value === 'want' ? FAR : leaving.value === 'pass' ? -FAR : 0} />
          </div>
        )}
        <div className="deck-said" role="status">
          {said && last && (
            <p className={others.length ? 'match' : 'aside'}>
              {others.length > 0
                ? <><b>It's a match!</b> {names([me!, ...others]).replace(/^y/, 'Y')} want {last.idea.title}. </>
                : <>{last.value === 'want' ? 'Keen on' : last.value === 'pass' ? 'Passed on' : 'Maybe to'} {last.idea.title}. {waiting.length > 0 && `Still to swipe: ${names(waiting)}.`}</>}
              {others.length > 0 && !last.idea.date && <button type="button" className="linkish" onClick={() => openIdea(last.idea.id)}>Pick a day</button>}
            </p>
          )}
        </div>
      </div>

      <div className="deck-btns" role="group" aria-label={top ? `Your vote on ${top.title}` : 'Your last vote'}>
        <button type="button" className="btn" disabled={!last} onClick={undo}>Undo</button>
        {top && <button type="button" className="btn" onClick={() => vote('pass')}><span aria-hidden="true">←</span>Pass</button>}
        {top && <button type="button" className="btn" onClick={() => vote('maybe')}>Maybe</button>}
        {top && <button type="button" className="btn btn-go" onClick={() => vote('want')}>Keen<span aria-hidden="true">→</span></button>}
      </div>

      {!top && both.length > 0 && (
        <section className="panel">
          <h2>Matches without a day yet</h2>
          <ul className="fits">
            {both.map((i) => (
              <li key={i.id}>
                <button type="button" onClick={() => openIdea(i.id)}>
                  <b>{i.title}</b><Badges ids={votesFor(trip, i.id).want} /><small>Pick a day</small>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function Card({ idea, onVote }: { idea: Idea; onVote: (v: Value, from: number, shot: number) => void }) {
  const { trip, openIdea } = useTrip();
  const count = photosOf(trip, idea.id).length;
  const [picked, setShot] = useState(0);
  const shot = Math.min(picked, Math.max(0, count - 1));
  const [dx, setDx] = useState(0);
  const drag = useRef<{ id: number; x: number; y: number; at: number; on: boolean } | null>(null);
  const moved = useRef(false);
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    // Safari on iPhone takes the drag for itself and cancels ours, whatever
    // touch-action says, unless something here listens for touches and claims
    // them. React's own touch handlers can't: they're passive.
    const el = ref.current!;
    const claim = (e: TouchEvent) => drag.current?.on && e.cancelable && e.preventDefault();
    el.addEventListener('touchstart', claim, { passive: false });
    el.addEventListener('touchmove', claim, { passive: false });
    return () => (el.removeEventListener('touchstart', claim), el.removeEventListener('touchmove', claim));
  }, []);
  const drop = () => {
    drag.current = null;
    setDx(0);
  };
  return (
    <article
      ref={ref}
      className={`card card-top${drag.current?.on ? ' card-held' : ''}`}
      aria-label={idea.title}
      style={{ transform: dx ? `translateX(${dx}px) rotate(${dx / 22}deg)` : undefined }}
      onDragStart={(e) => e.preventDefault()}
      onPointerDown={(e) => {
        moved.current = false;
        if (e.isPrimary && e.button === 0) drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY, at: e.timeStamp, on: false };
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d || d.id !== e.pointerId) return;
        const x = e.clientX - d.x;
        if (!d.on) {
          // Only take over once it's clearly sideways, so taps and scrolling still work.
          if (Math.abs(x) < 8 || Math.abs(x) < Math.abs(e.clientY - d.y)) return;
          d.on = moved.current = true;
          e.currentTarget.setPointerCapture(e.pointerId);
        }
        setDx(x);
      }}
      onPointerUp={(e) => {
        const d = drag.current;
        if (!d?.on || d.id !== e.pointerId) return void (drag.current = null);
        const x = e.clientX - d.x;
        const flick = Math.abs(x) > 30 && Math.abs(x) / Math.max(1, e.timeStamp - d.at) > FAST;
        drop();
        if (Math.abs(x) > FAR || flick) onVote(x > 0 ? 'want' : 'pass', x, shot);
      }}
      onPointerCancel={drop}
      // Letting go over a link at the end of a swipe isn't a tap on it.
      onClickCapture={(e) => {
        if (!moved.current) return;
        moved.current = false;
        e.preventDefault();
        e.stopPropagation();
      }}
    >
      <Face idea={idea} shot={shot} />
      {count > 1 ? (
        <>
          <button type="button" className="card-tap card-back" aria-label="Previous picture" disabled={shot === 0} onClick={() => setShot(shot - 1)} />
          <button type="button" className="card-tap card-on" aria-label="Next picture" disabled={shot === count - 1} onClick={() => setShot(shot + 1)} />
        </>
      ) : (
        <button type="button" className="card-tap" aria-label={`Details of ${idea.title}`} tabIndex={-1} onClick={() => openIdea(idea.id)} />
      )}
      <button type="button" className="card-more" onClick={() => openIdea(idea.id)}>Details</button>
      <Stamp dx={dx} />
    </article>
  );
}

/** The picture fills the card, with the words over the bottom of it. */
function Face({ idea, shot }: { idea: Idea; shot: number }) {
  const { trip } = useTrip();
  const { name } = usePeople();
  const photos = photosOf(trip, idea.id);
  const talk = trip.comment.filter((c) => c.idea === idea.id).at(-1);
  return (
    <>
      <span className="card-glyph" aria-hidden="true">{cat(idea.category).glyph}</span>
      {photos[shot] && <Photo src={photos[shot].src} alt={photos.length > 1 ? `Picture ${shot + 1} of ${photos.length}` : ''} />}
      {/* Fetched early, so tapping on doesn't wait. */}
      {photos[shot + 1] && <span className="card-soon" aria-hidden="true"><Photo src={photos[shot + 1].src} /></span>}
      {photos.length > 1 && <span className="card-dots" aria-hidden="true">{photos.map((p, n) => <i key={p.id} className={n === shot ? 'on' : ''} />)}</span>}
      <div className="card-over">
        <h2>{idea.title}</h2>
        <p className="card-facts">{[cat(idea.category).label, whenOf(idea), facts(idea, !!idea.date), statusOf(idea)].filter(Boolean).join(' · ')}</p>
        {idea.notes && <p className="card-notes">{idea.notes}</p>}
        {/* With a picture to look at, what friends said waits in the details. */}
        {talk && !photos.length && <p className="card-notes"><b>{name(talk.person)}:</b> {talk.text}</p>}
      </div>
    </>
  );
}

const Stamp = ({ dx }: { dx: number }) =>
  dx === 0 ? null : <span className={`stamp ${dx > 0 ? 'stamp-want' : 'stamp-pass'}`} style={{ opacity: Math.min(1, Math.abs(dx) / FAR) }} aria-hidden="true">{dx > 0 ? 'Keen' : 'Pass'}</span>;
