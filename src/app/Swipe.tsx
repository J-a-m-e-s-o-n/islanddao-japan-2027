/**
 * One idea at a time: right for keen, left for pass. It saves the same votes as
 * the buttons in the list, so nobody has to swipe if they'd rather not.
 */
import { useEffect, useRef, useState } from 'react';
import type { Item } from '../lib/schema.ts';
import { matches, votesFor } from '../lib/trip.ts';
import { cat, facts, mapsUrl, statusOf, whenOf } from './Ideas.tsx';
import { Badges, Linked, useNames, usePeople, useTrip } from './ui.tsx';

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
  const [leaving, setLeaving] = useState<{ idea: Idea; value: Value; from: number } | null>(null);

  // Friends' votes reorder the list. The card you're looking at stays put.
  const showing = useRef<string | undefined>(undefined);
  const top = list.find((i) => i.id === showing.current) ?? list[0];
  showing.current = top?.id;
  const next = list.find((i) => i !== top);

  const vote = async (value: Value, from = 0) => {
    if (!top) return;
    setLeaving({ idea: top, value, from });
    setLast({ idea: top, value });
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

  return (
    <div className="deck">
      <div className="deck-cards">
        {next && <div className="card card-next" inert aria-hidden="true"><Face idea={next} /></div>}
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
            <Face idea={leaving.idea} />
            <Stamp dx={leaving.value === 'want' ? FAR : leaving.value === 'pass' ? -FAR : 0} />
          </div>
        )}
      </div>

      {top && (
        <div className="deck-btns" role="group" aria-label={`Your vote on ${top.title}`}>
          <button type="button" className="btn" onClick={() => vote('pass')}><span aria-hidden="true">← </span>Pass</button>
          <button type="button" className="btn" onClick={() => vote('maybe')}>Maybe</button>
          <button type="button" className="btn btn-go" onClick={() => vote('want')}>Keen<span aria-hidden="true"> →</span></button>
        </div>
      )}

      <div className="deck-said" role="status">
        {last && (
          <p className={others.length ? 'match' : 'quiet'}>
            {others.length > 0
              ? <><b>It's a match!</b> You and {names(others)} want {last.idea.title}. </>
              : <>{last.value === 'want' ? 'Keen on' : last.value === 'pass' ? 'Passed on' : 'Maybe to'} {last.idea.title}. {waiting.length > 0 && `Still to swipe: ${names(waiting)}. `}</>}
            {others.length > 0 && !last.idea.date && <button type="button" className="linkish" onClick={() => openIdea(last.idea.id)}>Pick a day</button>}{' '}
            <button type="button" className="linkish" onClick={undo}>Undo</button>
          </p>
        )}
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

function Card({ idea, onVote }: { idea: Idea; onVote: (v: Value, from: number) => void }) {
  const { trip, openIdea } = useTrip();
  const { name } = usePeople();
  const talk = trip.comment.filter((c) => c.idea === idea.id);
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
        if (Math.abs(x) > FAR || flick) onVote(x > 0 ? 'want' : 'pass', x);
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
      <Face idea={idea} />
      {talk.length > 0 && <p className="card-talk"><b>{name(talk.at(-1)!.person)}:</b> {talk.at(-1)!.text}</p>}
      <p className="links">
        <a href={mapsUrl(idea)} target="_blank" rel="noopener noreferrer">Google Maps</a>
        {idea.link && <a href={idea.link} target="_blank" rel="noopener noreferrer">Website</a>}
        <button type="button" className="linkish" onClick={() => openIdea(idea.id)}>{talk.length > 1 ? `All ${talk.length} comments` : 'Comment'}</button>
      </p>
      <Stamp dx={dx} />
    </article>
  );
}

function Face({ idea }: { idea: Idea }) {
  return (
    <>
      <div className="card-head">
        <span className="card-glyph" aria-hidden="true">{cat(idea.category).glyph}</span>
        <h2>{idea.title}</h2>
      </div>
      <p className="facts">{[cat(idea.category).label, whenOf(idea), facts(idea, !!idea.date), statusOf(idea)].filter(Boolean).join(' · ')}</p>
      {idea.notes && <p className="card-notes"><Linked text={idea.notes} /></p>}
    </>
  );
}

const Stamp = ({ dx }: { dx: number }) =>
  dx === 0 ? null : <span className={`stamp ${dx > 0 ? 'stamp-want' : 'stamp-pass'}`} style={{ opacity: Math.min(1, Math.abs(dx) / FAR) }} aria-hidden="true">{dx > 0 ? 'Keen' : 'Pass'}</span>;
