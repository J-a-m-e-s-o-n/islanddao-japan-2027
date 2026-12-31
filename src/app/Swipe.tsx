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

/** Two taps closer than this are one tap: the second is on a card nobody has seen. */
const TWICE = 350;

/** `more` is how many are waiting that a filter is hiding. */
export function Deck({ list, more = 0, stays }: { list: Idea[]; more?: number; stays?: boolean }) {
  const { trip, me, put, del, openIdea, sheets, offline } = useTrip();
  const names = useNames();
  /** Votes made here, oldest first, so they can be taken back one by one. */
  const [done, setDone] = useState<{ id: string; value: Value; at: number }[]>([]);
  const [leaving, setLeaving] = useState<{ idea: Idea; value: Value; from: number; shot: number } | null>(null);
  /** When a match gets announced it's laid over the next card, so not for long. */
  const [said, setSaid] = useState(false);
  /** Pictures that won't load are passed over. A new connection is a new chance. */
  const [bad, setBad] = useState<ReadonlySet<string>>(new Set());
  const wasOffline = useRef(false);
  useEffect(() => {
    // Not at the start: a picture can fail before this first runs, and would be forgotten.
    if (wasOffline.current && !offline) setBad(new Set());
    wasOffline.current = offline;
  }, [offline]);
  const failed = (src: string) => setBad((b) => new Set(b).add(src));
  const shotsOf = (i: Idea) => photosOf(trip, i.id).map((p) => p.src).filter((src) => !bad.has(src));

  // Friends' votes reorder the list. The card you're looking at stays put.
  const showing = useRef<string | undefined>(undefined);
  const top = list.find((i) => i.id === showing.current) ?? list[0];
  showing.current = top?.id;
  const next = list.find((i) => i !== top);

  const myVote = (idea: string) => trip.vote.find((v) => v.idea === idea && v.person === me)?.value;
  // Only what's still true: it may have been changed in its details since.
  const last = done.findLast((d) => myVote(d.id) === d.value);
  const lastIdea = last && trip.idea.find((i) => i.id === last.id);

  // Voted in a sheet meanwhile? Then "undo" would no longer mean the last thing you did.
  const mine = trip.vote.filter((v) => v.person === me).map((v) => `${v.id}${v.value}`).sort().join();
  const before = useRef<string | null>(null);
  useEffect(() => {
    if (sheets > 0) before.current ??= mine;
    else if (before.current !== null) {
      if (before.current !== mine) setDone([]);
      before.current = null;
    }
  }, [sheets, mine]);

  const pressed = useRef(0);
  const vote = async (value: Value, from = 0, shot = 0) => {
    if (!top) return;
    const at = performance.now();
    if (from === 0 && at - pressed.current < TWICE) return;
    pressed.current = at;
    setLeaving({ idea: top, value, from, shot });
    setDone((d) => [...d, { id: top.id, value, at }]);
    setSaid(true);
    // If it doesn't save, the card comes back by itself and a message says why.
    if (!(await put('vote', `${top.id}.${me}`, { idea: top.id, person: me!, value }))) setDone((d) => d.filter((x) => x.at !== at));
  };
  const undo = async () => {
    if (!last) return;
    showing.current = last.id;
    setLeaving(null);
    setSaid(false);
    setDone((d) => d.filter((x) => x !== last));
    // Still there after all, so it can still be undone.
    if (!(await del('vote', `${last.id}.${me}`))) setDone((d) => [...d, last].sort((a, b) => a.at - b.at));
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

  const others = last?.value === 'want' ? votesFor(trip, last.id).want.filter((p) => p !== me) : [];
  const both = matches(trip, me!);
  useEffect(() => {
    if (!said) return;
    const timer = setTimeout(() => setSaid(false), 7000);
    return () => clearTimeout(timer);
  }, [said, last?.at]);

  // The buttons go with the last card. Whoever was using them shouldn't be left nowhere.
  const end = useRef<HTMLHeadingElement>(null);
  const any = !!top;
  const had = useRef(any);
  useEffect(() => {
    if (had.current && !any && sheets === 0) end.current?.focus({ preventScroll: true });
    had.current = any;
  }, [any, sheets]);

  const match = said && lastIdea && others.length > 0;
  return (
    <div className="deck">
      <div className="deck-cards">
        {next && <div key={next.id} className="card card-next" inert aria-hidden="true"><Face idea={next} shots={shotsOf(next)} shot={0} onBad={failed} /></div>}
        {top ? (
          <Card key={top.id} idea={top} shots={shotsOf(top)} onVote={vote} onBad={failed} />
        ) : (
          <div className="card card-done">
            <h2 ref={end} tabIndex={-1}>{more ? "That's all of this kind" : "That's all of them"}</h2>
            <p className="quiet">{more ? `${more} more to swipe under “All”.` : `New ${stays ? 'places' : 'ideas'} turn up here when someone adds one.`}</p>
          </div>
        )}
        {leaving && (
          <div key={`${leaving.idea.id}-gone`} className={`card card-leaving card-${leaving.value}`} style={{ '--from': `${leaving.from}px` } as React.CSSProperties} aria-hidden="true" inert onAnimationEnd={() => setLeaving(null)}>
            <Face idea={leaving.idea} shots={shotsOf(leaving.idea)} shot={leaving.shot} onBad={failed} />
            <Stamp dx={leaving.value === 'want' ? FAR : leaving.value === 'pass' ? -FAR : 0} />
          </div>
        )}
        {match && (
          <p className="match">
            <b>It's a match!</b> <span>{names([me!, ...others]).replace(/^y/, 'Y')} want {lastIdea.title}.</span>
            {!lastIdea.date && <button type="button" className="linkish" onClick={() => openIdea(lastIdea.id)}>{lastIdea.category === 'stay' ? 'See the place' : 'Pick a day'}</button>}
          </p>
        )}
        {/* What sighted people get from watching the cards. */}
        <p className="unseen" role="status">
          {said && lastIdea && `${last.value === 'want' ? 'Keen on' : last.value === 'pass' ? 'Passed on' : 'Maybe to'} ${lastIdea.title}. ${others.length ? `It's a match with ${names(others)}. ` : ''}`}
          {top && `Showing ${top.title}.`}
        </p>
      </div>

      <div className="deck-btns" role="group" aria-label={top ? `Your vote on ${top.title}` : 'Your last vote'}>
        <button type="button" className="btn" aria-disabled={!last} aria-label={lastIdea ? `Undo your vote on ${lastIdea.title}` : 'Undo'} onClick={undo}>Undo</button>
        {top && <button type="button" className="btn" onClick={() => vote('pass')}><span aria-hidden="true">←</span>Pass</button>}
        {top && <button type="button" className="btn" onClick={() => vote('maybe')}>Maybe</button>}
        {top && <button type="button" className="btn btn-go" onClick={() => vote('want')}>Keen<span aria-hidden="true">→</span></button>}
      </div>

      {!top && !stays && both.length > 0 && (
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

interface Shots {
  shots: string[];
  onBad: (src: string) => void;
}

function Card({ idea, shots, onVote, onBad }: Shots & { idea: Idea; onVote: (v: Value, from: number, shot: number) => void }) {
  const { openIdea } = useTrip();
  const count = shots.length;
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
        drop();
        if (e.isPrimary && e.button === 0) drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY, at: e.timeStamp, on: false };
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d || d.id !== e.pointerId) return;
        // Let go somewhere off the card, where we couldn't see it.
        if (e.pointerType === 'mouse' && !(e.buttons & 1)) return drop();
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
      <Face idea={idea} shots={shots} shot={shot} onBad={onBad} />
      {count > 1 ? (
        <>
          <button type="button" className="card-tap card-back" aria-label="Previous picture" aria-disabled={shot === 0} onClick={() => setShot(Math.max(0, shot - 1))} />
          <button type="button" className="card-tap card-on" aria-label="Next picture" aria-disabled={shot === count - 1} onClick={() => setShot(Math.min(count - 1, shot + 1))} />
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
function Face({ idea, shots, shot, onBad }: Shots & { idea: Idea; shot: number }) {
  const { trip } = useTrip();
  const { name } = usePeople();
  const talk = trip.comment.filter((c) => c.idea === idea.id).at(-1);
  return (
    <>
      <span className="card-glyph" aria-hidden="true">{cat(idea.category).glyph}</span>
      {shots[shot] && <Photo src={shots[shot]} alt={shots.length > 1 ? `Picture ${shot + 1} of ${shots.length}` : ''} onBad={onBad} />}
      {/* Fetched early, so tapping on doesn't wait. */}
      {shots[shot + 1] && <span className="card-soon" aria-hidden="true"><Photo src={shots[shot + 1]} onBad={onBad} /></span>}
      {shots.length > 1 && <span className="card-dots" aria-hidden="true">{shots.map((src, n) => <i key={src} className={n === shot ? 'on' : ''} />)}</span>}
      {/* Enough to decide on. The rest waits in the details, so the picture shows. */}
      <div className="card-over">
        <h2>{idea.title}</h2>
        <p className="card-facts">{idea.category === 'stay' ? facts(idea) || cat(idea.category).label : [whenOf(idea), idea.area ?? cat(idea.category).label, idea.cost && '¥'.repeat(idea.cost), statusOf(idea)].filter(Boolean).join(' · ')}</p>
        {idea.notes && <p className="card-notes">{idea.notes}</p>}
        {talk && !shots.length && <p className="card-notes"><b>{name(talk.person)}:</b> {talk.text}</p>}
      </div>
    </>
  );
}

const Stamp = ({ dx }: { dx: number }) =>
  dx === 0 ? null : <span className={`stamp ${dx > 0 ? 'stamp-want' : 'stamp-pass'}`} style={{ opacity: Math.min(1, Math.abs(dx) / FAR) }} aria-hidden="true">{dx > 0 ? 'Keen' : 'Pass'}</span>;
