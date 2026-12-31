import { Component, useEffect, useState, type ReactNode } from 'react';
import { todayInJapan } from '../lib/dates.ts';
import { LINES } from '../lib/schema.ts';
import { nudges } from '../lib/trip.ts';
import { api, useTripData, type ApiError } from './client.ts';
import Days from './Days.tsx';
import Home from './Home.tsx';
import Ideas, { IdeaSheet } from './Ideas.tsx';
import Info, { PersonFields } from './Info.tsx';
import Money from './Money.tsx';
import Plan from './Plan.tsx';
import Todos from './Todos.tsx';
import { Badge, Field, Message, SaveForm, TripContext, useFormId, useTrip, type View } from './ui.tsx';

const VIEWS: { key: View; label: string; page: () => React.ReactNode }[] = [
  { key: 'home', label: 'Home', page: Home },
  { key: 'days', label: 'Days', page: Days },
  { key: 'ideas', label: 'Ideas', page: Ideas },
  { key: 'plan', label: 'Plan', page: Plan },
  { key: 'todos', label: 'To-do', page: Todos },
  { key: 'money', label: 'Money', page: Money },
  { key: 'info', label: 'Info', page: Info },
];
/**
 * #ideas, or #ideas/some-id with an idea open, so both can be linked to.
 * #vote is Ideas showing only what you haven't voted on.
 */
const parse = (): { view: View; idea: string | null } => {
  const [v, idea] = location.hash.slice(1).split('/');
  if (v === 'vote') return { view: 'ideas', idea: null };
  return { view: VIEWS.find((x) => x.key === v)?.key ?? 'home', idea: idea || null };
};

/** One page that can't be drawn shouldn't take the rest of the site with it. */
class Safe extends Component<{ children: ReactNode }, { broke: boolean }> {
  state = { broke: false };
  static getDerivedStateFromError() {
    return { broke: true };
  }
  render() {
    return this.state.broke ? <p className="empty">This page hit a problem. The rest of the trip still works, and nothing was lost.</p> : this.props.children;
  }
}

export default function App() {
  const data = useTripData();
  const { phase, trip, me } = data;
  const [sheets, setSheets] = useState(0);
  const [where, setWhere] = useState<{ view: View; idea: string | null }>({ view: 'home', idea: null });
  const [today, setToday] = useState(() => todayInJapan());

  useEffect(() => {
    const read = () => setWhere(parse());
    read();
    addEventListener('hashchange', read);
    const clock = setInterval(() => setToday(todayInJapan()), 60_000);
    if ('serviceWorker' in navigator && import.meta.env.PROD) {
      // Hand over what this page loaded, so it opens offline from the first
      // visit and not just the second.
      navigator.serviceWorker.register('/sw.js').then(() => navigator.serviceWorker.ready).then((r) => {
        const files = performance.getEntriesByType('resource').map((x) => new URL(x.name)).filter((u) => u.origin === location.origin && u.pathname.startsWith('/_astro/')).map((u) => u.pathname);
        r.active?.postMessage({ files });
      }).catch(() => {});
    }
    return () => (removeEventListener('hashchange', read), clearInterval(clock));
  }, []);

  if (phase === 'loading') return <p className="center quiet">Loading the trip…</p>;
  if (phase === 'locked') return <Join onIn={data.signedIn} />;
  if (phase === 'broken') {
    return (
      <main className="gate"><div className="gate-card">
        <h1>Can't open the trip</h1>
        <p>{data.problem}</p>
        <button type="button" className="btn btn-go" onClick={data.refresh}>Try again</button>
      </div></main>
    );
  }

  const known = trip.person.some((p) => p.id === me);
  const go = (to: string) => {
    location.hash = to;
    scrollTo(0, 0);
  };
  const Page = VIEWS.find((v) => v.key === where.view)!.page;
  const urgent = known ? nudges(trip, me!, today).length : 0;

  return (
    <TripContext.Provider value={{ ...data, today, go, openIdea: (id) => (location.hash = `${where.view}/${id}`), sheets, setSheets }}>
      {!known ? (
        <WhoAreYou />
      ) : (
        <div className="app">
          <nav className="nav" aria-label="Main">
            {VIEWS.map((v) => (
              <a key={v.key} href={`#${v.key}`} aria-current={where.view === v.key ? 'page' : undefined} onClick={() => scrollTo(0, 0)}>
                {v.label}
                {v.key === 'home' && urgent > 0 && <i aria-label={`${urgent} waiting on you`}>{urgent}</i>}
              </a>
            ))}
          </nav>
          {data.offline && <p className="offline" role="status">You're offline. This is the last copy saved on this device, and changes won't save.</p>}
          <main key={where.view}><Safe><Page /></Safe></main>
          {where.idea && <Safe key={where.idea}><IdeaSheet id={where.idea} onClose={() => (location.hash = where.view)} /></Safe>}
        </div>
      )}
      {sheets === 0 && <Message />}
    </TripContext.Provider>
  );
}

function Join({ onIn }: { onIn: () => Promise<void> }) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <main className="gate">
      <form
        className="gate-card"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError('');
          try {
            await api('POST', '/api/session', { passcode: String(new FormData(e.currentTarget).get('passcode')) });
            await onIn();
          } catch (err) {
            setError((err as ApiError).message);
          }
          setBusy(false);
        }}
      >
        <p className="gate-kicker">IslandDAO · 1–19 March 2027</p>
        <h1>Tokyo, together</h1>
        <Field label="Group passcode"><input name="passcode" type="password" required autoFocus autoComplete="current-password" /></Field>
        {error && <p className="warn" role="alert">{error}</p>}
        <button className="btn btn-go" disabled={busy}>{busy ? 'Opening…' : 'Open the trip'}</button>
      </form>
    </main>
  );
}

function WhoAreYou() {
  const { trip, items, me, setMe, put, restore } = useTrip();
  const removed = items.find((i) => i.kind === 'person' && i.id === me && i.deletedAt);
  const free = LINES.findIndex((_, i) => !trip.person.some((p) => p.line === i));
  const [line, setLine] = useState(Math.max(0, free));
  const [fresh, setFresh] = useState(trip.person.length === 0);
  const formId = useFormId();
  return (
    <main className="gate">
      <div className="gate-card">
        <p className="gate-kicker">IslandDAO · 1–19 March 2027</p>
        <h1>Tokyo, together</h1>
        <h2>Who are you?</h2>
        {removed && (
          <p className="quiet">
            {(removed as { name: string }).name} was taken off the trip.{' '}
            <button type="button" className="linkish" onClick={() => restore('person', removed.id)}>Put me back</button>
          </p>
        )}
        {trip.person.length > 0 && (
          <ul className="pick">
            {trip.person.map((p) => <li key={p.id}><button type="button" onClick={() => setMe(p.id)}><Badge id={p.id} big />{p.name}</button></li>)}
          </ul>
        )}
        {!fresh ? (
          <button type="button" className="btn" onClick={() => setFresh(true)}>I'm new here</button>
        ) : (
          <SaveForm
            onSave={async (form) => {
              const f = new FormData(form);
              const name = String(f.get('name')).trim();
              const id = formId(name);
              const ok = await put('person', id, { name, line, needs: String(f.get('needs')).trim() || null }, id);
              if (ok) setMe(id);
              return ok;
            }}
          >
            <PersonFields line={line} setLine={setLine} />
            <button className="btn btn-go">Join the trip</button>
          </SaveForm>
        )}
      </div>
    </main>
  );
}
