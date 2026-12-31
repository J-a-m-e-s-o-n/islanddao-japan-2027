import { useEffect, useMemo, useRef, useState } from 'react';
import { ALMANAC, EVENT, long, range, runs, WD, weekday } from '../lib/dates.ts';
import { calendarDays, everyoneDays, presence, whoIsIn, type Presence } from '../lib/trip.ts';
import { Badge, useNames, usePeople, useTrip } from './ui.tsx';

const NEXT: Record<Presence, 'in' | 'maybe' | 'out'> = { unset: 'in', out: 'in', in: 'maybe', maybe: 'out' };
const SAY: Record<Presence, string> = { in: 'in town', maybe: 'maybe', out: 'not in town', unset: 'not set' };

export default function Days() {
  const { trip, me, put, today } = useTrip();
  const { name, color } = usePeople();
  const names = useNames();
  const [who, setWho] = useState(me!);
  const [mark, setMark] = useState<'in' | 'maybe' | 'out'>('in');
  const days = useMemo(() => calendarDays(trip), [trip]);
  const together = everyoneDays(trip);
  const scroller = useRef<HTMLDivElement>(null);

  // Open on today once the trip is under way.
  useEffect(() => {
    const el = scroller.current?.querySelector<HTMLElement>('[data-today]');
    if (el && scroller.current) scroller.current.scrollLeft = el.offsetLeft - 140;
  }, []);

  const mine = trip.days.find((d) => d.id === who)?.days ?? {};
  const save = (change: Record<string, 'in' | 'maybe' | 'out'>) => put('days', who, { days: { ...mine, ...change } });
  const inDays = Object.keys(mine).filter((d) => mine[d] === 'in').sort();

  const best = days
    .map((d) => ({ d, n: whoIsIn(trip, d).in.length }))
    .reduce((top, x) => (x.n > top.n ? { n: x.n, days: [x.d] } : x.n === top.n && x.n > 0 ? { n: top.n, days: [...top.days, x.d] } : top), { n: 0, days: [] as string[] });

  return (
    <>
      <header className="page-head">
        <h1>Days in town</h1>
        <p>
          {together.length > 0
            ? <>Everyone's here <b>{runs(together)}</b>.</>
            : best.n > 1
              ? <>Most of you, {best.n} of {trip.person.length}, are here <b>{runs(best.days)}</b>.</>
              : 'Each person is a line. Where every line stops together, you can all make plans.'}
        </p>
      </header>

      <form
        className="panel days-form"
        onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          const from = String(f.get('from'));
          const to = String(f.get('to'));
          if (from && to && from <= to) void save(Object.fromEntries(range(from, to).map((d) => [d, mark])));
        }}
      >
        <label className="field">
          <span className="field-label">Who</span>
          <select value={who} onChange={(e) => setWho(e.target.value)}>
            {trip.person.map((p) => <option key={p.id} value={p.id}>{p.id === me ? `${p.name} (you)` : p.name}</option>)}
          </select>
        </label>
        <label className="field">
          <span className="field-label">From</span>
          <input type="date" name="from" required min="2027-01-01" max="2027-12-31" defaultValue={inDays[0] ?? EVENT.start} key={`f${who}${inDays[0]}`} />
        </label>
        <label className="field">
          <span className="field-label">To</span>
          <input type="date" name="to" required min="2027-01-01" max="2027-12-31" defaultValue={inDays.at(-1) ?? EVENT.end} key={`t${who}${inDays.at(-1)}`} />
        </label>
        <fieldset className="seg" aria-label="Mark these days as">
          {(['in', 'maybe', 'out'] as const).map((m) => (
            <button key={m} type="button" aria-pressed={mark === m} onClick={() => setMark(m)}>
              {{ in: 'In town', maybe: 'Maybe', out: 'Away' }[m]}
            </button>
          ))}
        </fieldset>
        <button className="btn btn-go">Set these days</button>
      </form>

      <div className="map" ref={scroller} tabIndex={0} role="region" aria-label="Who is in town each day">
        <table style={{ '--n': days.length } as React.CSSProperties}>
          <thead>
            <tr>
              <td className="map-name" />
              {days.map((d) => {
                const note = ALMANAC.find((a) => a.date === d);
                const wd = weekday(d);
                return (
                  <th
                    key={d}
                    scope="col"
                    data-today={d === today || undefined}
                    className={[wd === 0 || wd === 6 ? 'weekend' : '', d >= EVENT.start && d <= EVENT.end ? 'during' : '', together.includes(d) ? 'together' : ''].join(' ')}
                    title={note ? `${long(d)}: ${note.label}` : long(d)}
                  >
                    <span>{WD[wd][0]}</span>
                    <b>{+d.slice(8)}</b>
                    {(+d.slice(8) === 1 || d === days[0]) && <i>{long(d).slice(-3)}</i>}
                    {note && <u aria-hidden="true" />}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {trip.person.map((p, row) => (
              <tr key={p.id} style={{ '--line': color(p.id) } as React.CSSProperties} className={p.id === who ? 'editing' : ''}>
                <th scope="row" className="map-name"><Badge id={p.id} /><span>{p.name}</span></th>
                {days.map((d, i) => {
                  const s = presence(trip, p.id, d);
                  const on = (x?: string) => !!x && ['in', 'maybe'].includes(presence(trip, p.id, x));
                  const cls = ['stop', s, on(days[i - 1]) ? 'joined-l' : '', on(days[i + 1]) ? 'joined-r' : ''].join(' ');
                  const all = together.includes(d) ? (row === 0 ? 'x-top' : row === trip.person.length - 1 ? 'x-end' : 'x-mid') : '';
                  return (
                    <td key={d} className={all}>
                      {p.id === who ? (
                        <button type="button" className={cls} onClick={() => save({ [d]: NEXT[s] })} aria-label={`${p.name}, ${long(d)}: ${SAY[s]}. Tap to change.`} />
                      ) : (
                        <span className={cls} role="img" aria-label={SAY[s]} />
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <th scope="row" className="map-name"><span>In town</span></th>
              {days.map((d) => {
                const w = whoIsIn(trip, d);
                return <td key={d} title={w.maybe.length ? `Maybe ${names(w.maybe)}` : undefined}>{w.in.length || '–'}{w.maybe.length > 0 && <sup>+{w.maybe.length}</sup>}</td>;
              })}
            </tr>
          </tfoot>
        </table>
      </div>
      <p className="key">
        <span><i className="k-in" />In town</span>
        <span><i className="k-maybe" />Maybe</span>
        <span><i className="k-all" />Everyone's here</span>
        <span>Tap a day on {who === me ? 'your' : `${name(who)}'s`} line to change it.</span>
      </p>

      <section className="panel">
        <h2>Worth knowing</h2>
        <ul className="plain">
          {ALMANAC.map((a) => <li key={a.label}><b>{long(a.date)}</b> {a.label} <a href={a.source} target="_blank" rel="noopener noreferrer">source</a></li>)}
        </ul>
      </section>
    </>
  );
}
