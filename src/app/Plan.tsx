import { useState } from 'react';
import { ALMANAC, EVENT, long, short, WD, weekday } from '../lib/dates.ts';
import { SLOTS } from '../lib/schema.ts';
import { calendarDays, dayTrouble, going, isOn, nearby, presence, score, slotOf, sortTime, votesFor, whoIsIn } from '../lib/trip.ts';
import { IdeaForm, statusOf } from './Ideas.tsx';
import { Badges, Sheet, usePeople, useTrip } from './ui.tsx';

export default function Plan() {
  const { trip, today, openIdea, go } = useTrip();
  const { name } = usePeople();
  const [adding, setAdding] = useState<string | null>(null);
  const [past, setPast] = useState(false);
  const all = calendarDays(trip);
  const hidden = today > all[0] && today <= all.at(-1)! ? all.filter((d) => d < today).length : 0;
  const days = past ? all : all.slice(hidden);

  return (
    <>
      <header className="page-head">
        <h1>Plan</h1>
        <p>All times are Japan time. <button type="button" className="linkish" onClick={() => go('info')}>Get this in your own calendar</button></p>
        {hidden > 0 && <button type="button" className="btn btn-quiet" onClick={() => setPast(!past)}>{past ? 'Hide past days' : `Show ${hidden} past days`}</button>}
      </header>
      <ol className="cal" style={{ '--lead': ((weekday(days[0]) + 6) % 7) + 1 } as React.CSSProperties}>
        {days.map((d) => {
          const here = whoIsIn(trip, d);
          const plans = trip.idea
            .filter((i) => isOn(i, d))
            .sort((a, b) => sortTime(a).localeCompare(sortTime(b)));
          const moves = trip.travel.filter((t) => t.date === d);
          const nights = trip.stay.filter((s) => s.from === d);
          return (
            <li key={d} className={['day', d === today ? 'day-today' : '', d >= EVENT.start && d <= EVENT.end ? '' : 'day-off'].join(' ')}>
              <header>
                <h2><span>{WD[weekday(d)]}</span> {short(d)}{d === today && <em>Today</em>}</h2>
                <Badges ids={here.in} /><Badges ids={here.maybe} faded />
              </header>
              {ALMANAC.filter((a) => a.date === d).map((a) => <p key={a.label} className="day-note">{a.label}</p>)}
              {nights.map((s) => <p key={s.id} className="day-note">Check in: {s.name}</p>)}
              {moves.map((t) => <p key={t.id} className="day-note">{t.time} {name(t.person)} {t.direction === 'arrive' ? 'arrives' : 'leaves'}</p>)}
              {plans.map((i) => {
                const slot = slotOf(i);
                const g = going(trip, i, d);
                return (
                  <button key={i.id} type="button" className={`event${i.bookedBy ? ' event-booked' : ''}`} onClick={() => openIdea(i.id)}>
                    <span className="event-when">{i.time ?? (slot ? SLOTS.find((s) => s.key === slot)!.label : 'Any time')}</span>
                    <b>{i.title}</b>
                    {dayTrouble(trip, i, d).shut && <small>Shut on {WD[weekday(d)]}</small>}
                    {statusOf(i) && <small>{statusOf(i)}</small>}
                    <span className="who"><Badges ids={g.going} /><Badges ids={g.unsure} faded /></span>
                  </button>
                );
              })}
              <button type="button" className="day-add" aria-label={`Add to ${long(d)}`} onClick={() => setAdding(d)}>+ Add</button>
            </li>
          );
        })}
      </ol>
      {adding && <AddToDay date={adding} onClose={() => setAdding(null)} />}
    </>
  );
}

/** Ideas that suit this day, best first, or a brand new one. */
function AddToDay({ date, onClose }: { date: string; onClose: () => void }) {
  const { trip, put } = useTrip();
  const [fresh, setFresh] = useState(false);
  const open = trip.idea
    .filter((i) => !i.date && i.category !== 'stay')
    .map((i) => {
      const v = votesFor(trip, i.id);
      const here = v.want.filter((p) => presence(trip, p, date) === 'in');
      return { i, near: nearby(trip, i).filter((o) => isOn(o, date)).map((o) => o.title), here, away: v.want.filter((p) => presence(trip, p, date) === 'out'), shut: !!i.closed?.includes(weekday(date)) };
    })
    .sort((a, b) => Number(a.shut) - Number(b.shut) || b.here.length - a.here.length || b.near.length - a.near.length || score(trip, b.i.id) - score(trip, a.i.id));
  return (
    <Sheet title={`Add to ${long(date)}`} onClose={onClose}>
      {fresh || open.length === 0 ? (
        <IdeaForm date={date} onDone={onClose} />
      ) : (
        <>
          <ul className="fits">
            {open.map(({ i, near, here, away, shut }) => (
              <li key={i.id}>
                <button type="button" disabled={shut} onClick={() => { void put('idea', i.id, { date }); onClose(); }}>
                  <b>{i.title}</b>
                  <Badges ids={here} />
                  <small>{shut ? `Shut on ${WD[weekday(date)]}` : here.length ? `${here.length} keen and in town${away.length ? `, ${away.length} away` : ''}` : 'No one keen is in town yet'}{!shut && near.length > 0 && `. Near ${near.join(' and ')}`}</small>
                </button>
              </li>
            ))}
          </ul>
          <button type="button" className="btn" onClick={() => setFresh(true)}>Something new</button>
        </>
      )}
    </Sheet>
  );
}
