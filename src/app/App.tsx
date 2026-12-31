import { Component, useEffect, useState, type ReactNode } from 'react';
import { todayInJapan } from '../lib/dates.ts';
import { nudges } from '../lib/trip.ts';
import { api, changed, useTripData, type ApiError } from './client.ts';
import Days from './Days.tsx';
import Home from './Home.tsx';
import Ideas, { IdeaSheet } from './Ideas.tsx';
import Info, { PersonFields } from './Info.tsx';
import Money from './Money.tsx';
import Plan from './Plan.tsx';
import Stays from './Stays.tsx';
import Todos from './Todos.tsx';
import { Field, Message, SaveForm, TripContext, useTrip, type View } from './ui.tsx';

const VIEWS: { key: View; label: string; page: () => React.ReactNode }[] = [
  { key: 'home', label: 'Home', page: Home },
  { key: 'days', label: 'Days', page: Days },
  { key: 'ideas', label: 'Ideas', page: Ideas },
  { key: 'stays', label: 'Stays', page: Stays },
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
  const [joined, setJoined] = useState(false);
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
  if (phase === 'locked') return <Welcome onIn={(fresh) => (setJoined(fresh), data.signedIn())} />;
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
        <main className="gate"><div className="gate-card">
          <h1>You're not on this trip</h1>
          <p>Someone took you off it. They can put you back from Info → Deleted.</p>
          <button type="button" className="btn" onClick={data.signOut}>Sign out</button>
        </div></main>
      ) : joined ? (
        <SetUp onDone={() => (setJoined(false), go('days'))} />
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

/** Signing in, or making an account. Nothing about the trip shows until then. */
function Welcome({ onIn }: { onIn: (fresh: boolean) => Promise<void> }) {
  const [fresh, setFresh] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [show, setShow] = useState(false);
  const [code, setCode] = useState(false);
  const swap = (to: boolean) => (setFresh(to), setError(''));
  return (
    <main className="gate">
      <form
        className="gate-card"
        onSubmit={async (e) => {
          e.preventDefault();
          const f = Object.fromEntries(new FormData(e.currentTarget));
          setBusy(true);
          setError('');
          try {
            await api('POST', fresh ? '/api/account' : '/api/session', f);
            await onIn(fresh);
          } catch (err) {
            const { status, message } = err as ApiError;
            // Only asked for when the group has one.
            if (fresh && status === 403) setCode(true);
            setError(message);
          }
          setBusy(false);
        }}
      >
        <p className="gate-kicker">IslandDAO · 1–19 March 2027</p>
        <h1>Tokyo, together</h1>
        <div className="seg" role="group" aria-label="Sign in or create an account">
          <button type="button" aria-pressed={!fresh} onClick={() => swap(false)}>Sign in</button>
          <button type="button" aria-pressed={fresh} onClick={() => swap(true)}>Create account</button>
        </div>
        <Field label="Your name" hint={fresh ? 'What your friends call you. If one of them already added you, use that name.' : undefined}>
          <input name="name" required maxLength={40} autoComplete="username" autoCapitalize="words" autoCorrect="off" spellCheck={false} />
        </Field>
        <Field label="Password" hint={fresh ? 'At least 6 characters. Anything you\'ll remember, but not one you use elsewhere.' : undefined}>
          <input name="password" type={show ? 'text' : 'password'} required minLength={fresh ? 6 : undefined} maxLength={200} autoComplete={fresh ? 'new-password' : 'current-password'} autoCapitalize="none" autoCorrect="off" spellCheck={false} />
        </Field>
        <label className="tickbox"><input type="checkbox" checked={show} onChange={(e) => setShow(e.target.checked)} /> Show password</label>
        {fresh && code && <Field label="Group code" hint="Ask whoever sent you here."><input name="code" required autoComplete="off" /></Field>}
        {error && <p className="warn" role="alert">{error}</p>}
        <button className="btn btn-go" disabled={busy}>{busy ? 'One moment…' : fresh ? 'Create account' : 'Sign in'}</button>
        {!fresh && <p className="quiet">Forgot it? Any friend on the trip can give you a new one from Info → People.</p>}
      </form>
    </main>
  );
}

/** Right after making an account: the few things friends need to know. */
function SetUp({ onDone }: { onDone: () => void }) {
  const { trip, me, put } = useTrip();
  const [person] = useState(() => trip.person.find((p) => p.id === me)!);
  const [line, setLine] = useState(person.line);
  return (
    <main className="gate">
      <div className="gate-card">
        <p className="gate-kicker">You're in, and this device will remember you</p>
        <h1>Hi {person.name}</h1>
        <SaveForm
          onSave={async (form) => {
            const f = new FormData(form);
            const now = { name: String(f.get('name')).trim(), line, needs: String(f.get('needs')).trim() || null };
            const ok = await put('person', person.id, changed(person, now));
            if (ok) onDone();
            return ok;
          }}
        >
          <PersonFields name={person.name} needs={person.needs} line={line} setLine={setLine} />
          <button className="btn btn-go">Next: when are you in town?</button>
        </SaveForm>
      </div>
    </main>
  );
}
