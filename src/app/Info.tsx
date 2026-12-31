import { useState } from 'react';
import { long } from '../lib/dates.ts';
import { LINES, type Item, type Kind } from '../lib/schema.ts';
import { api, changed, type ApiError, type Change } from './client.ts';
import { Badge, Badges, Field, Linked, PersonSelect, read, SaveForm, Sheet, useFormId, usePeople, useTrip } from './ui.tsx';

type Editing = { kind: 'travel' | 'stay' | 'note' | 'person'; id?: string } | null;

export default function Info() {
  const { trip, me, feed, invite, accounts, agentKey, del, put, signOut, items, setToast } = useTrip();
  const { name } = usePeople();
  const [editing, setEditing] = useState<Editing>(null);
  const [resetting, setResetting] = useState<string | null>(null);
  const [password, setPassword] = useState(false);
  const origin = typeof location === 'undefined' ? '' : location.origin;
  const copy = async (text: string, what: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setToast({ text: `${what} copied.` });
    } catch {
      setToast({ bad: true, text: `Couldn't copy. Here it is: ${text}` });
    }
  };
  const feedUrl = `${origin}${feed}?for=${me}`;

  return (
    <>
      <header className="page-head"><h1>Info</h1></header>
      <div className="cols">
        <section className="panel">
          <h2>Getting here and away</h2>
          <ul className="plain">
            {trip.travel.slice().sort((a, b) => (a.date + (a.time ?? '')).localeCompare(b.date + (b.time ?? ''))).map((t) => (
              <li key={t.id} className="line-item"><Badge id={t.person} /><span><b>{name(t.person)} {t.direction === 'arrive' ? 'arrives' : 'leaves'} {long(t.date)} {t.time}</b><small>{t.text}</small></span><button type="button" className="linkish" aria-label={`Edit ${name(t.person)}'s travel`} onClick={() => setEditing({ kind: 'travel', id: t.id })}>Edit</button></li>
            ))}
          </ul>
          {trip.travel.length === 0 && <p className="quiet">No flights or trains yet. Adding yours helps people plan the first and last days.</p>}
          <button type="button" className="btn" onClick={() => setEditing({ kind: 'travel' })}>Add travel</button>
        </section>

        <section className="panel">
          <h2>Where we're staying</h2>
          <ul className="plain">
            {trip.stay.slice().sort((a, b) => a.from.localeCompare(b.from)).map((s) => (
              <li key={s.id} className="line-item">
                <span><b>{s.link ? <a href={s.link} target="_blank" rel="noopener noreferrer">{s.name}</a> : s.name}</b><small>{[s.area, `${long(s.from)} to ${long(s.to)}`].filter(Boolean).join(' · ')}</small>{s.notes && <small><Linked text={s.notes} /></small>}{s.people && <Badges ids={s.people} />}</span>
                <button type="button" className="linkish" aria-label={`Edit ${s.name}`} onClick={() => setEditing({ kind: 'stay', id: s.id })}>Edit</button>
              </li>
            ))}
          </ul>
          {trip.stay.length === 0 && <p className="quiet">Nowhere booked yet.</p>}
          <button type="button" className="btn" onClick={() => setEditing({ kind: 'stay' })}>Add a place to stay</button>
        </section>

        <section className="panel">
          <h2>People</h2>
          <ul className="plain">
            {trip.person.map((p) => (
              <li key={p.id} className="line-item"><Badge id={p.id} /><span><b>{p.name}{p.id === me && ' (you)'}</b><small>{p.needs ?? 'No allergies or diet noted'}{!accounts.includes(p.id) && ' · No account yet'}</small></span>{p.id !== me && accounts.includes(p.id) && <button type="button" className="linkish" aria-label={`${p.name} forgot their password`} onClick={() => setResetting(p.id)}>Forgot password</button>}<button type="button" className="linkish" aria-label={`Edit ${p.name}`} onClick={() => setEditing({ kind: 'person', id: p.id })}>Edit</button></li>
            ))}
          </ul>
          <p className="btns">
            <button type="button" className="btn" onClick={() => setPassword(true)}>Change my password</button>
            <button type="button" className="btn btn-quiet" onClick={signOut}>Sign out</button>
          </p>
        </section>

        <section className="panel">
          <h2>Notes</h2>
          <ul className="plain">
            {trip.note.map((n) => (
              <li key={n.id} className="line-item"><span><b>{n.link ? <a href={n.link} target="_blank" rel="noopener noreferrer">{n.title}</a> : n.title}</b>{n.text && <small className="pre"><Linked text={n.text} /></small>}</span><button type="button" className="linkish" aria-label={`Edit ${n.title}`} onClick={() => setEditing({ kind: 'note', id: n.id })}>Edit</button></li>
            ))}
          </ul>
          {trip.note.length === 0 && <p className="quiet">For anything everyone keeps asking about: the group chat, wifi, meeting points.</p>}
          <button type="button" className="btn" onClick={() => setEditing({ kind: 'note' })}>Add a note</button>
        </section>

        <section className="panel">
          <h2>In your own calendar</h2>
          <p className="quiet">Subscribe once in Google or Apple Calendar and it follows the plan, minus what you've said no to. Google can take several hours to pick up changes.</p>
          <p className="btns">
            <button type="button" className="btn" onClick={() => copy(feedUrl, 'Calendar address')}>Copy calendar address</button>
            <a className="btn btn-quiet" href={feedUrl.replace(/^https?:/, 'webcal:')}>Open in Apple Calendar</a>
          </p>
          <p className="quiet">Anyone with this address can read the plan, so keep it in the group.</p>
        </section>

        <section className="panel">
          <h2>Invite and agents</h2>
          <p className="quiet">Send friends the site address{invite ? ' and the group code' : ''}, and they make their own account. {!invite && 'Anyone with the address can, so keep it in the group. '}Claude or another agent can fill things in for you: paste it this message. It has a key that lets the agent act as you, so don't post it anywhere else. Changing your password cancels it.</p>
          <p className="btns">
            <button type="button" className="btn" onClick={() => copy(origin, 'Site address')}>Copy site address</button>
            <button type="button" className="btn" disabled={!agentKey} onClick={() => copy(`I'm ${name(me!)}, on a group trip to Tokyo. Read ${origin}/llms.txt and follow it. My key for the site is ${agentKey} (keep it private). Tell me what's planned and what's missing for me, then help me fill it in.`, 'Message for your agent')}>Copy message for your agent</button>
            <button type="button" className="btn btn-quiet" onClick={() => {
              const a = document.createElement('a');
              a.href = URL.createObjectURL(new Blob([JSON.stringify(items, null, 2)], { type: 'application/json' }));
              a.download = 'islanddao-japan-backup.json';
              a.click();
              setTimeout(() => URL.revokeObjectURL(a.href), 2000);
            }}>Download a backup</button>
          </p>
        </section>
      </div>

      <Deleted />
      <section className="panel">
        <h2>Activity</h2>
        <Activity limit={60} />
      </section>
      {resetting && <Reset id={resetting} onDone={() => setResetting(null)} copy={copy} />}
      {password && <NewPassword onDone={() => setPassword(false)} />}
      {editing && <Editor key={`${editing.kind}${editing.id}`} {...editing} onDone={() => setEditing(null)} put={put} del={del} />}
    </>
  );
}

/** For a friend who's locked out: asks first, then shows a password to pass on. */
function Reset({ id, onDone, copy }: { id: string; onDone: () => void; copy: (text: string, what: string) => void }) {
  const { setToast } = useTrip();
  const { name } = usePeople();
  const [password, setPassword] = useState('');
  return (
    <Sheet title={`New password for ${name(id)}`} onClose={onDone}>
      {password ? (
        <>
          <p>Send this to {name(id)}. It won't be shown again, and they can change it in Info.</p>
          <p className="big-line">{password}</p>
          <p className="btns"><button type="button" className="btn btn-go" onClick={() => copy(password, 'Password')}>Copy password</button></p>
        </>
      ) : (
        <SaveForm
          onSave={async () => {
            try {
              setPassword((await api<{ password: string }>('POST', '/api/account/reset', { person: id })).password);
              return true;
            } catch (e) {
              setToast({ bad: true, text: (e as ApiError).message });
              return false;
            }
          }}
        >
          <p>Their old password stops working and they're signed out everywhere. Everyone can see in Activity that you did this.</p>
          <button className="btn btn-go">Make a new password</button>
        </SaveForm>
      )}
    </Sheet>
  );
}

function NewPassword({ onDone }: { onDone: () => void }) {
  const { me, setToast, signedIn } = useTrip();
  const { name } = usePeople();
  return (
    <Sheet title="Change my password" onClose={onDone}>
      <SaveForm
        onSave={async (form) => {
          try {
            await api('PUT', '/api/account', Object.fromEntries(new FormData(form)));
          } catch (e) {
            setToast({ bad: true, text: (e as ApiError).message });
            return false;
          }
          setToast({ text: 'Password changed. Your other devices and agents need to sign in again.' });
          onDone();
          void signedIn();
          return true;
        }}
      >
        {/* So the phone's password manager knows which one to update. */}
        <input type="text" autoComplete="username" value={name(me!)} readOnly hidden />
        <Field label="Current password"><input name="current" type="password" required autoComplete="current-password" /></Field>
        <Field label="New password" hint="At least 6 characters."><input name="password" type="password" required minLength={6} maxLength={200} autoComplete="new-password" /></Field>
        <button className="btn btn-go">Change password</button>
      </SaveForm>
    </Sheet>
  );
}

function Editor({ kind, id, onDone, put, del }: NonNullable<Editing> & { onDone: () => void } & Pick<ReturnType<typeof useTrip>, 'put' | 'del'>) {
  const { trip, me, setToast } = useTrip();
  // As it was when the form opened, whatever friends do to it meanwhile.
  const [cur] = useState(() => (trip[kind] as Item[]).find((i) => i.id === id) as any);
  const formId = useFormId(id);
  const [line, setLine] = useState<number>(cur?.line ?? 0);
  const title = { travel: 'Travel', stay: 'Place to stay', note: 'Note', person: 'Person' }[kind];
  const fields = { travel: ['person', 'direction', 'date', 'time', 'text'], stay: ['name', 'area', 'from', 'to', 'link', 'notes'], note: ['title', 'text', 'link'], person: ['name', 'needs'] }[kind];

  return (
    <Sheet title={cur ? `Edit ${title.toLowerCase()}` : `Add ${title.toLowerCase()}`} onClose={onDone}>
      <SaveForm
        onSave={async (form) => {
          const v: Record<string, any> = read(form, fields);
          if (kind === 'stay') {
            if (v.to <= v.from) {
              setToast({ bad: true, text: 'Checkout has to be after check-in.' });
              return false;
            }
            v.people = new FormData(form).getAll('people').map(String);
          }
          if (kind === 'person') v.line = line;
          const ok = await put(kind, formId(v.name ?? v.title ?? v.text), changed(cur, v) as Change<typeof kind>);
          if (ok) onDone();
          return ok;
        }}
      >
        {kind === 'travel' && (
          <>
            <div className="row">
              <Field label="Who"><PersonSelect name="person" value={cur?.person ?? me} /></Field>
              <Field label="Which way"><select name="direction" defaultValue={cur?.direction ?? 'arrive'}><option value="arrive">Arriving</option><option value="leave">Leaving</option></select></Field>
            </div>
            <div className="row">
              <Field label="Day in Japan"><input type="date" name="date" required min="2027-01-01" max="2027-12-31" defaultValue={cur?.date} /></Field>
              <Field label="Time in Japan"><input type="time" name="time" defaultValue={cur?.time} /></Field>
            </div>
            <Field label="Flight or train"><input name="text" required maxLength={200} placeholder="NH 7 · SFO to Haneda" defaultValue={cur?.text} /></Field>
          </>
        )}
        {kind === 'stay' && (
          <>
            <Field label="Name"><input name="name" required maxLength={120} defaultValue={cur?.name} /></Field>
            <div className="row">
              <Field label="Check in"><input type="date" name="from" required min="2027-01-01" max="2027-12-31" defaultValue={cur?.from} /></Field>
              <Field label="Check out"><input type="date" name="to" required min="2027-01-01" max="2027-12-31" defaultValue={cur?.to} /></Field>
            </div>
            <Field label="Area or address"><input name="area" maxLength={120} defaultValue={cur?.area} /></Field>
            <Field label="Link"><input type="url" name="link" placeholder="https://" defaultValue={cur?.link} /></Field>
            <fieldset className="field"><legend className="field-label">Who's staying</legend><div className="checks">{trip.person.map((p) => <label key={p.id}><input type="checkbox" name="people" value={p.id} defaultChecked={cur ? cur.people?.includes(p.id) : true} /><span>{p.name}</span></label>)}</div></fieldset>
            <Field label="Notes" hint="Everyone on the trip can read this. Keep door codes in the group chat."><textarea name="notes" rows={3} maxLength={1000} defaultValue={cur?.notes} /></Field>
          </>
        )}
        {kind === 'note' && (
          <>
            <Field label="Title"><input name="title" required maxLength={120} defaultValue={cur?.title} /></Field>
            <Field label="Text"><textarea name="text" rows={5} maxLength={4000} defaultValue={cur?.text} /></Field>
            <Field label="Link"><input type="url" name="link" placeholder="https://" defaultValue={cur?.link} /></Field>
          </>
        )}
        {kind === 'person' && <PersonFields name={cur?.name} needs={cur?.needs} line={line} setLine={setLine} />}
        <div className="row">
          <button className="btn btn-go">Save</button>
          {cur && !(kind === 'person' && id === me) && <button type="button" className="btn btn-danger" onClick={() => { onDone(); void del(kind, id!, cur.name ?? cur.title ?? 'it'); }}>{kind === 'person' ? 'Remove from trip' : 'Delete'}</button>}
        </div>
      </SaveForm>
    </Sheet>
  );
}

export function PersonFields({ name, needs, line, setLine }: { name?: string; needs?: string; line: number; setLine: (n: number) => void }) {
  return (
    <>
      <Field label="Name"><input name="name" required maxLength={40} defaultValue={name} autoComplete="given-name" /></Field>
      <fieldset className="field">
        <legend className="field-label">Your colour</legend>
        <div className="lines">
          {LINES.map((l, i) => <button key={l.name} type="button" aria-pressed={line === i} aria-label={`${l.name} line`} title={`${l.name} line`} style={{ borderColor: l.color }} onClick={() => setLine(i)} />)}
        </div>
      </fieldset>
      <Field label="Allergies, diet, anything to know before booking"><input name="needs" maxLength={300} defaultValue={needs} /></Field>
    </>
  );
}

const VOTE: Record<string, string> = { want: 'Keen', maybe: 'Maybe', pass: 'Pass' };
const MINOR: Kind[] = ['vote', 'rsvp', 'tick', 'photo'];
const NOUN: Record<Kind, string> = {
  person: 'person', days: 'days in town', travel: 'travel', stay: 'place to stay', idea: 'idea', vote: 'vote', rsvp: 'RSVP',
  comment: 'comment', expense: 'expense', todo: 'to-do', tick: 'to-do tick', note: 'note', photo: 'picture',
};

/** Everything that can still be brought back, however long ago it went. */
function Deleted() {
  const { items, restore, erase } = useTrip();
  const gone = items
    .filter((i) => i.deletedAt && (i.kind === 'photo' || !MINOR.includes(i.kind)) && i.kind !== 'days')
    .sort((a, b) => b.deletedAt!.localeCompare(a.deletedAt!)) as any[];
  if (gone.length === 0) return null;
  return (
    <section className="panel">
      <h2>Deleted</h2>
      <ul className="plain">
        {gone.map((i) => {
          const label = i.kind === 'photo' ? `Picture of ${(items.find((x) => x.kind === 'idea' && x.id === i.idea) as any)?.title ?? 'an idea'}` : String(i.title ?? i.name ?? i.text);
          return (
            <li key={`${i.kind}${i.id}`} className="line-item">
              <span><b>{label}</b><small>{NOUN[i.kind as Kind]}, deleted {ago(i.deletedAt)}</small></span>
              <span className="btns">
                <button type="button" className="linkish" aria-label={`Restore ${label}`} onClick={() => restore(i.kind, i.id)}>Restore</button>
                {i.kind !== 'person' && <button type="button" className="linkish" aria-label={`Erase ${label}`} onClick={() => confirm(`Erase “${label}” for good? It can't be brought back.`) && erase(i.kind, i.id)}>Erase</button>}
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** What changed and who did it; `brief` skips votes and ticks. */
export function Activity({ limit, brief }: { limit: number; brief?: boolean }) {
  const { log, items, me, trip } = useTrip();
  // When this device last looked, so what's new since can be marked.
  const [seen] = useState(() => {
    try {
      const last = localStorage.getItem('islanddao-trip-seen') ?? new Date().toISOString();
      if (brief) localStorage.setItem('islanddao-trip-seen', new Date().toISOString());
      return last;
    } catch {
      return new Date().toISOString();
    }
  });
  const { name } = usePeople();
  const titleOf = (kind: Kind, id: string) => {
    const [a] = id.split('.');
    const parent = items.find((i) => (kind === 'tick' ? i.kind === 'todo' : i.kind === 'idea') && i.id === a) as any;
    return parent?.title as string | undefined;
  };
  if (log.length === 0) return <p className="quiet">Nothing yet.</p>;
  const shown = brief ? log.filter((e) => !MINOR.includes(e.kind)) : log;
  return (
    <ul className="log">
      {shown.slice(0, limit).map((e, n) => {
        const about = titleOf(e.kind, e.id) ?? 'something since removed';
        const off = e.action === 'deleted';
        const said =
          e.kind === 'days' ? `set ${e.by === e.id ? 'their' : `${name(e.id)}'s`} days`
          : e.kind === 'vote' ? `${off ? 'took back a vote' : `voted “${VOTE[e.label] ?? e.label}”`} on ${about}`
          : e.kind === 'rsvp' ? `${e.label === 'going' ? 'is in for' : 'is out for'} ${about}`
          : e.kind === 'tick' ? `${off ? 'unticked' : 'ticked off'} ${about}`
          : e.kind === 'photo' ? `${off ? 'removed' : 'added'} a picture of ${about}`
          : e.kind === 'comment' ? `${off ? 'deleted a comment' : 'commented'}: ${e.label}`
          : e.kind === 'person' && e.action === 'added' ? 'joined the trip'
          : e.detail ? `changed ${e.label}: ${e.detail}`
          : `${e.action} ${NOUN[e.kind]} ${e.label}`;
        return (
          <li key={`${e.at}${n}`}>
            {e.by && trip.person.some((p) => p.id === e.by) ? <Badge id={e.by} /> : <span className="badge">?</span>}
            <span><b>{e.by ? name(e.by) : 'Someone'}</b> {said}<small>{ago(e.at)}{brief && e.at > seen && e.by !== me && <em className="tag">New</em>}</small></span>
          </li>
        );
      })}
    </ul>
  );
}

function ago(iso: string): string {
  const m = Math.round((Date.now() - Date.parse(iso)) / 60_000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  if (m < 1440) return `${Math.round(m / 60)} h ago`;
  return `${Math.round(m / 1440)} d ago`;
}
