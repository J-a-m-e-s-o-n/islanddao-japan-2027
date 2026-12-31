import { useState } from 'react';
import { ALMANAC, EVENT, addDays, daysBetween, long, runs } from '../lib/dates.ts';
import { bedlessNights, bookingOf, catchUp, dayTrouble, everyoneDays, going, hasSetDays, isOn, lastDay, nudges, sortTime, whoIsIn } from '../lib/trip.ts';
import { Activity } from './Info.tsx';
import { Badge, Badges, useNames, usePeople, useTrip } from './ui.tsx';

export default function Home() {
  const { trip, me, today, go, openIdea, invite } = useTrip();
  const { name } = usePeople();
  const names = useNames();
  const todo = nudges(trip, me!, today);
  const away = daysBetween(today, EVENT.start);
  const together = everyoneDays(trip).filter((d) => d >= today);
  const unset = trip.person.filter((p) => !hasSetDays(trip, p.id));

  const board = [
    ...trip.idea.filter((i) => i.date && lastDay(i)! >= today).map((i) => {
      const date = isOn(i, today) ? today : i.date!;
      const g = going(trip, i, date);
      return { key: i.id, date, sort: sortTime(i), time: i.time, what: i.title, where: i.area, who: g.going, unsure: g.unsure, open: () => openIdea(i.id), flag: dayTrouble(trip, i, date).shut ? 'Shut that day' : i.bookedBy ? 'Booked' : i.needsBooking ? 'Not booked' : '' };
    }),
    ...trip.travel.filter((t) => t.date >= today).map((t) => ({ key: t.id, date: t.date, sort: sortTime(t), time: t.time, unsure: [] as string[], what: `${name(t.person)} ${t.direction === 'arrive' ? 'arrives' : 'leaves'}`, where: t.text, who: [t.person], open: () => go('info'), flag: '' })),
  ]
    .sort((a, b) => a.date.localeCompare(b.date) || a.sort.localeCompare(b.sort))
    .slice(0, 6);
  const soon = ALMANAC.filter((a) => a.date >= today && a.date <= addDays(today, 7));
  const now = whoIsIn(trip, today).in;
  const stays = trip.stay.filter((s) => s.to >= today).sort((a, b) => a.from.localeCompare(b.from));
  const places = trip.idea.filter((i) => i.category === 'stay' && !bookingOf(trip, i.id)).length;
  const bedless = trip.person.filter((p) => p.sharing !== false).map((p) => ({ id: p.id, nights: bedlessNights(trip, p.id, today) })).filter((p) => p.nights.length > 0);

  return (
    <>
      <section className="board" aria-label="Next up">
        <header>
          <button type="button" className="board-me" onClick={() => go('info')}><Badge id={me!} />{name(me!)}</button>
          <h1>{away > 0 ? `${away} ${away === 1 ? 'day' : 'days'} to go` : today <= EVENT.end ? long(today) : 'That was the trip'}</h1>
          <p>{now.length > 0 ? `In town today: ${names(now)}` : `${EVENT.name} · Tokyo · 1–19 March 2027`}</p>
        </header>
        {board.length === 0 ? (
          <p className="board-empty">Nothing on the calendar yet. Put a favourite idea on a day and it shows up here.</p>
        ) : (
          <ol>
            {board.map((b) => (
              <li key={b.key}>
                <button type="button" onClick={b.open}>
                  <span className="board-when">{b.date === today ? 'Today' : long(b.date)}<b>{b.time ?? ''}</b></span>
                  <span className="board-what">{b.what}<small>{[b.where, b.flag].filter(Boolean).join(' · ')}</small></span>
                  <span className="who"><Badges ids={b.who} /><Badges ids={b.unsure} faded /></span>
                </button>
              </li>
            ))}
          </ol>
        )}
        {soon.map((a) => <p key={a.label} className="board-note">{long(a.date)}: {a.label}</p>)}
      </section>

      <CatchUp />

      <div className="cols">
        <section className="panel">
          <h2>Waiting on you</h2>
          {todo.length === 0 ? (
            <p className="quiet">Nothing. You're all caught up.</p>
          ) : (
            <ul className="nudges">
              {todo.map((n) => (
                <li key={n.key}>
                  <button type="button" onClick={() => go(n.to)}>
                    <span>{n.text}</span>
                    {n.urgent && <em>Soon</em>}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="panel">
          <h2>All here together</h2>
          {trip.person.length < 2 ? (
            <p className="quiet">You're the only one here so far. Send your friends this site's address{invite ? ' and the group code' : ''}, and they'll make their own account.</p>
          ) : together.length > 0 ? (
            <p className="big-line">{runs(together)}<small>{together.length} {together.length === 1 ? 'day' : 'days'}. Good for the big group plans.</small></p>
          ) : (
            <p className="quiet">{unset.length > 0 ? `Shows up once everyone has set their days. Still to go: ${names(unset.map((p) => p.id))}.` : 'No single day works for everyone. Days shows the best partial overlap.'}</p>
          )}
          <button type="button" className="btn" onClick={() => go('days')}>See everyone's days</button>
        </section>

        <section className="panel">
          <h2>Where we're staying</h2>
          {stays.length === 0 && <p className="quiet">Nowhere yet. Add your Airbnb or hotel so everyone knows where to meet.</p>}
          {stays.length > 0 && (
            <ul className="plain">
              {stays.map((s) => (
                <li key={s.id} className="line-item">
                  <span><b>{s.link ? <a href={s.link} target="_blank" rel="noopener noreferrer">{s.name}</a> : s.name}</b><small>{[s.area, `${long(s.from)} to ${long(s.to)}`].filter(Boolean).join(' · ')}</small>{s.people && <Badges ids={s.people} />}</span>
                </li>
              ))}
            </ul>
          )}
          {bedless.length > 0 && (
            <div>
              <h3>Still need a bed</h3>
              <ul className="plain">
                {bedless.map((p) => <li key={p.id} className="line-item"><Badge id={p.id} /><span>{name(p.id)}<small>{p.nights.length === 1 ? 'Night' : 'Nights'} of {runs(p.nights)}</small></span></li>)}
              </ul>
            </div>
          )}
          <p className="btns">
            <button type="button" className="btn" onClick={() => go('stays')}>{places ? `See ${places} ${places === 1 ? 'suggestion' : 'suggestions'}` : 'Find a place together'}</button>
            <button type="button" className="btn btn-quiet" onClick={() => go('stays')}>{stays.length ? 'Add or change a booking' : "I've booked one"}</button>
          </p>
        </section>

        <section className="panel">
          <h2>Latest changes</h2>
          <Activity limit={5} brief />
        </section>
      </div>
    </>
  );
}

/** What friends said and changed since you last looked, one row per idea. */
function CatchUp() {
  const { trip, log, me, openIdea } = useTrip();
  const { name } = usePeople();
  const names = useNames();
  const key = `islanddao-trip-read.${me}`;
  const [read, setRead] = useState<Record<string, string>>(() => {
    try { return JSON.parse(localStorage.getItem(key) ?? '{}') ?? {}; } catch { return {}; }
  });
  const joined = trip.person.find((p) => p.id === me)!.createdAt;
  const news = catchUp(trip, log, me!, (id) => read[id] ?? joined);
  if (news.length === 0) return null;
  const mark = (rows: typeof news) => {
    const next = { ...read, ...Object.fromEntries(rows.map((n) => [n.idea.id, n.at])) };
    setRead(next);
    try { localStorage.setItem(key, JSON.stringify(next)); } catch { /* private mode: it just shows again */ }
  };
  return (
    <section className="panel">
      <h2>Catch up</h2>
      <ul className="nudges news">
        {news.map((n) => {
          const last = n.comments.at(-1);
          return (
            <li key={n.idea.id}>
              <button type="button" onClick={() => (mark([n]), openIdea(n.idea.id))}>
                <span>
                  <b>{n.idea.title}</b>
                  {n.change && <small>{n.change.charAt(0).toUpperCase() + n.change.slice(1)}</small>}
                  {n.keen.length > 0 && <small>{names(n.keen)} {n.keen.length === 1 ? 'is' : 'are'} keen</small>}
                  {last && <small>{name(last.person)}: “{last.text}”{n.comments.length > 1 && ` and ${n.comments.length - 1} more`}</small>}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      <button type="button" className="btn btn-quiet" onClick={() => mark(news)}>Mark all as read</button>
    </section>
  );
}
