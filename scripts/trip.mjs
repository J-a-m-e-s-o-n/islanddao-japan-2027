#!/usr/bin/env node
/**
 * The trip from the command line, for agents and anyone who prefers it.
 * Talks to the same live plan as the website. `pnpm trip help` lists commands.
 */
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { bestDays, bookingOf, everyoneDays, going, move, nudges, settlements, setSpan, sharers, stayFit, todoState, toTrip, votesFor } from '../src/lib/trip.ts';
import { long, range, runs, todayInJapan } from '../src/lib/dates.ts';
import { KINDS, SCHEMAS, SLOTS, CATEGORIES } from '../src/lib/schema.ts';

if (existsSync('.env')) process.loadEnvFile('.env');

const HELP = `Usage: pnpm trip <command>

Look
  show                              Who's in town, the plan, open ideas, to-dos, money
  ideas                             Every idea with votes and its best days
  json [kind]                       Raw data
  fields [kind]                     What can be set on each kind of item

Change (as the person whose key is in TRIP_KEY)
  days <from> <to>                  Your whole stay; replaces the old one
  days <from> <to> maybe|out        Just those days. For a gap: set the stay, then "out"
  idea "<title>" [field=value ...]  e.g. idea "Ramen place" category=food area=Shinjuku
  vote <idea> <want|maybe|pass>
  sharing <yes|no>                  Want to share an Airbnb with the others, or sorted already
  idea "<name>" category=stay from=2027-03-06 to=2027-03-12 yen=180000 sleeps=4 link=…
                                    Suggest a place to stay; yen is the total
  plan <idea> <date> [HH:MM]        Put an idea on the calendar, or move it
  book <idea> [me|done] ["details"]  Say you'll book it, or that it's booked
  unplan <idea>
  coming <idea> <going|out>
  comment <idea> "<text>"
  photo <idea> <https address or file> [page it's from]
  done <to-do>                      Tick it off (undo: undone <to-do>)

Anything else
  set <kind> <id|new> field=value ...    Lists: split=a,b   Clear: field=
                                         Uneven split: amounts=Sam:3000,Kai:1500
  delete <kind> <id>
  deleted                           What can be brought back
  restore <kind> <id>

<idea> and <to-do> can be an id or part of the title.
Set TRIP_URL and TRIP_KEY in .env (see .env.example).`;

const fail = (msg) => {
  console.error(`✗ ${msg}`);
  process.exit(1);
};

const [cmd = 'help', ...args] = process.argv.slice(2);
if (['help', '--help', '-h'].includes(cmd)) {
  console.log(HELP);
  process.exit(0);
}
const base = (process.env.TRIP_URL ?? '').replace(/\/+$/, '');
const key = process.env.TRIP_KEY?.trim();

const shapeOf = (kind) => SCHEMAS[kind].shape ?? SCHEMAS[kind].innerType().shape;
if (cmd === 'fields') {
  for (const k of args[0] ? [args[0]] : KINDS) {
    if (!KINDS.includes(k)) fail(`There's no "${k}". Kinds: ${KINDS.join(', ')}.`);
    console.log(`${k}: ${Object.entries(shapeOf(k)).map(([f, t]) => (t.isOptional() ? `${f}?` : f)).join(', ')}`);
  }
  console.log(`\nidea.category: ${CATEGORIES.map((c) => c.key).join(' ')}\nidea.slot: ${SLOTS.map((s) => s.key).join(' ')}\nidea.closed: weekdays, 0 = Sunday, e.g. closed=1,2\ntodo.who: a person id, or "each" for everyone separately`);
  process.exit(0);
}
if (!base) fail('Set TRIP_URL in .env first. See .env.example.');
if (!/^https:\/\//.test(base) && !/^http:\/\/(localhost|127\.0\.0\.1)(:|$)/.test(base)) fail('TRIP_URL must start with https://, or the trip would be sent unprotected.');

if (!key) fail('Set TRIP_KEY in .env first. Your user finds it in the message under Info → Copy message for your agent.');

async function call(method, path, body) {
  let res;
  try {
    res = await fetch(base + path, {
      method,
      // A redirect could hand the key to another site.
      redirect: 'error',
      headers: { authorization: `Bearer ${key}`, 'content-type': body instanceof Uint8Array ? 'application/octet-stream' : 'application/json' },
      body: method === 'GET' ? undefined : body instanceof Uint8Array ? body : JSON.stringify(body ?? {}),
    });
  } catch (e) {
    fail(`Couldn't reach ${base}: ${e.cause?.message ?? e.message}`);
  }
  const data = await res.json().catch(() => null);
  if (!data) fail(`${base} answered ${res.status} with something that isn't the planner. Use the site's main address, not a preview link.`);
  if (!res.ok) fail(data.error);
  return data;
}

const { items, me: myId } = await call('GET', '/api/trip');
const trip = toTrip(items);
const today = todayInJapan();
const nameOf = (id) => items.find((i) => i.kind === 'person' && i.id === id)?.name ?? 'someone removed';
const names = (ids) => ids.map(nameOf).join(', ') || 'nobody';
const me = trip.person.find((p) => p.id === myId);
const needMe = () => me ?? fail('The person this key belongs to is no longer on the trip.');
const find = (kind, q) => {
  if (!q) fail(`Which ${kind}?`);
  const exact = trip[kind].find((i) => i.id === q);
  if (exact) return exact;
  const hits = trip[kind].filter((i) => i.title.toLowerCase().includes(q.toLowerCase()));
  if (hits.length === 1) return hits[0];
  fail(hits.length ? `"${q}" matches several: ${hits.map((h) => `${h.title} (${h.id})`).join('; ')}` : `No ${kind} matches "${q}".`);
};
const newId = (s = '') => `${s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32).replace(/-+$/, '') || 'x'}-${randomBytes(3).toString('hex')}`;

const number = (k, v) => {
  const n = Number(v);
  if (v.trim() === '' || !Number.isFinite(n)) fail(`${k} needs a plain number, not "${v}".`);
  return n;
};
const flag = (k, v) => {
  if (/^(true|yes|1)$/i.test(v)) return true;
  if (/^(false|no|0)$/i.test(v)) return false;
  return fail(`${k} should be yes or no, not "${v}".`);
};
const LISTS = { closed: (v) => number('closed', v), split: String, people: String };
const NUMBERS = ['yen', 'cost', 'line', 'sleeps'];
const FLAGS = ['needsBooking', 'settle', 'sharing'];
function fields(kind, pairs) {
  const out = {};
  for (const p of pairs) {
    const at = p.indexOf('=');
    if (at < 1) fail(`"${p}" should look like field=value.`);
    const k = p.slice(0, at);
    const v = p.slice(at + 1);
    if (!Object.hasOwn(shapeOf(kind), k)) fail(`${kind} has no field "${k}". Fields: ${Object.keys(shapeOf(kind)).join(', ')}.`);
    if (v === '') out[k] = null;
    else if (k === 'amounts') out[k] = Object.fromEntries(v.split(',').map((x) => [x.slice(0, x.lastIndexOf(':')).trim(), number(k, x.slice(x.lastIndexOf(':') + 1))]));
    else if (LISTS[k]) out[k] = v.split(',').map((x) => LISTS[k](x.trim()));
    else if (NUMBERS.includes(k)) out[k] = number(k, v);
    else if (FLAGS.includes(k)) out[k] = flag(k, v);
    else out[k] = v;
  }
  // People can be written as names.
  const person = (x) => {
    if (trip.person.some((p) => p.id === x)) return x;
    const hits = trip.person.filter((p) => p.name.toLowerCase() === String(x).toLowerCase());
    if (hits.length > 1) fail(`Two people are called ${x}. Use an id: ${hits.map((p) => p.id).join(', ')}`);
    return hits[0]?.id ?? x;
  };
  for (const k of ['person', 'paidBy', 'bookedBy', 'booker', 'who']) if (typeof out[k] === 'string') out[k] = person(out[k]);
  for (const k of ['split', 'people']) if (out[k]) out[k] = out[k].map(person);
  if (out.amounts) {
    out.amounts = Object.fromEntries(Object.entries(out.amounts).map(([p, n]) => [person(p), n]));
    out.split ??= Object.keys(out.amounts);
  }
  return out;
}
const put = async (kind, id, data, said) => {
  const { warnings = [] } = await call('PUT', `/api/items/${kind}/${id}`, data);
  console.log(`✓ ${said}`);
  for (const w of warnings) console.log(`! ${w}`);
};

const stayLine = (i) => {
  const v = votesFor(trip, i.id);
  const f = stayFit(trip, i);
  return `${i.title}  [${i.id}]\n    ${[i.area, i.from && i.to && `${long(i.from)} to ${long(i.to)}`, i.yen && `¥${i.yen} in all`, f.each && `¥${f.each} each a night for ${f.split}`, i.sleeps && `sleeps ${i.sleeps}`, bookingOf(trip, i.id) && 'booked', i.link].filter(Boolean).join(' · ')}\n    keen: ${names(v.want)} · maybe: ${names(v.maybe)} · pass: ${names(v.pass)} · not voted: ${names(v.waiting)}${f.full ? `\n    ! more people are keen than it sleeps` : ''}${f.short.map((p) => `\n    ! ${nameOf(p.id)} would still need ${runs(p.nights)}`).join('')}`;
};
const ideaLine = (i) => {
  if (i.category === 'stay') return stayLine(i);
  const v = votesFor(trip, i.id);
  return `${i.title}  [${i.id}]\n    ${[i.category, i.area, i.date && `${long(i.date)} ${i.time ?? ''}`.trim(), i.bookedBy ? 'booked' : i.needsBooking && (i.booker ? `${nameOf(i.booker)} is booking it` : 'NEEDS BOOKING')].filter(Boolean).join(' · ')}\n    keen: ${names(v.want)} · maybe: ${names(v.maybe)} · pass: ${names(v.pass)} · not voted: ${names(v.waiting)}`;
};

switch (cmd) {
  case 'show': {
    console.log(`Today in Japan: ${long(today)}\n\nPEOPLE`);
    for (const p of trip.person) {
      const d = trip.days.find((x) => x.id === p.id)?.days ?? {};
      const on = (v) => runs(Object.keys(d).filter((k) => d[k] === v).sort());
      console.log(`  ${p.name}${p.id === me?.id ? ' (you)' : ''}  [${p.id}]  in town: ${on('in') || 'not set'}${on('maybe') ? `, maybe ${on('maybe')}` : ''}${p.needs ? `\n    needs: ${p.needs}` : ''}`);
    }
    console.log(`  Everyone together: ${runs(everyoneDays(trip)) || 'no days yet'}`);
    console.log('\nTRAVEL AND STAYS');
    for (const t of trip.travel) console.log(`  ${long(t.date)} ${t.time ?? ''} ${nameOf(t.person)} ${t.direction === 'arrive' ? 'arrives' : 'leaves'}: ${t.text}  [${t.id}]`);
    for (const s of trip.stay) console.log(`  ${long(s.from)} to ${long(s.to)}: ${s.name}${s.area ? `, ${s.area}` : ''} · ${s.people?.length ? names(s.people) : 'everyone'}${s.notes ? ` · ${s.notes}` : ''}${s.link ? ` · ${s.link}` : ''}  [${s.id}]`);
    console.log('\nPLAN');
    for (const i of trip.idea.filter((x) => x.date).sort((a, b) => (a.date + (a.time ?? '99')).localeCompare(b.date + (b.time ?? '99')))) {
      console.log(`  ${long(i.date)} ${i.time ?? ''} ${i.title}${i.bookedBy ? ' (booked)' : i.needsBooking ? ' (NEEDS BOOKING)' : ''} · going: ${names(going(trip, i).going)}${going(trip, i).unsure.length ? ` · not sure: ${names(going(trip, i).unsure)}` : ''}  [${i.id}]`);
    }
    console.log('\nIDEAS WITHOUT A DAY');
    for (const i of trip.idea.filter((x) => !x.date && x.category !== 'stay')) console.log(`  ${ideaLine(i).replace(/\n/g, '\n  ')}`);
    console.log('\nPLACES TO STAY, TO CHOOSE FROM');
    for (const p of sharers(trip, today)) console.log(`  ${nameOf(p.id)} wants to share${p.nights.length ? `, needs ${runs(p.nights)}` : ''}`);
    const said = (v) => names(trip.person.filter((p) => p.sharing === v).map((p) => p.id));
    console.log(`  sorted already: ${said(false)} · haven't said: ${said(undefined)}`);
    for (const i of trip.idea.filter((x) => x.category === 'stay')) console.log(`  ${stayLine(i).replace(/\n/g, '\n  ')}`);
    console.log('\nTO-DO');
    for (const t of trip.todo) {
      const s = todoState(trip, t);
      if (!s.done) console.log(`  ${t.title}${t.due ? ` (by ${long(t.due)})` : ''}${t.who === 'each' ? ` · left: ${names(s.left)}` : t.who ? ` · ${nameOf(t.who)}` : ' · up for grabs'}  [${t.id}]`);
    }
    console.log('\nMONEY');
    for (const s of settlements(trip)) console.log(`  ${nameOf(s.from)} owes ${nameOf(s.to)} ¥${s.yen}`);
    if (!settlements(trip).length) console.log('  All square.');
    if (me) {
      console.log(`\nWAITING ON ${me.name.toUpperCase()}`);
      const list = nudges(trip, me.id, today);
      console.log(list.map((n) => `  ${n.text}`).join('\n') || '  Nothing.');
    }
    break;
  }
  case 'ideas':
    for (const i of trip.idea) {
      console.log(ideaLine(i));
      if (!i.date) for (const d of bestDays(trip, i, today, 3)) console.log(`    fits ${long(d.date)}: ${names(d.here)}${d.maybe.length ? ` (maybe ${names(d.maybe)})` : ''}${d.unknown.length ? ` · ${names(d.unknown)} hasn't set days` : ''}${d.clashes.length ? ` · clashes with ${d.clashes.join(', ')}` : ''}`);
      for (const c of trip.comment.filter((x) => x.idea === i.id)) console.log(`    ${nameOf(c.person)}: ${c.text}`);
    }
    if (!trip.idea.length) console.log('No ideas yet.');
    break;
  case 'json':
    if (args[0] && !KINDS.includes(args[0])) fail(`Kinds: ${KINDS.join(', ')}.`);
    console.log(JSON.stringify(args[0] ? trip[args[0]] : trip, null, 2));
    break;
  case 'days': {
    const [from, to, mark = 'in'] = args;
    const p = needMe();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(from ?? '') || !/^\d{4}-\d{2}-\d{2}$/.test(to ?? '') || from > to) fail('Use: days 2027-03-01 2027-03-12 [in|maybe|out]');
    if (!['in', 'maybe', 'out'].includes(mark)) fail(`"${mark}" should be in, maybe or out.`);
    const { item } = await call('PUT', `/api/items/days/${p.id}`, { days: setSpan(trip, p.id, range(from, to), mark) });
    const on = (v) => runs(Object.keys(item.days).filter((d) => item.days[d] === v).sort());
    console.log(`✓ ${p.name} is now in town ${on('in') || 'on no days'}${on('maybe') ? `, maybe ${on('maybe')}` : ''}`);
    break;
  }
  case 'idea': {
    const p = needMe();
    const [title, ...rest] = args;
    if (!title || /^\w+=/.test(title)) fail('Use: idea "Title" category=food area=Shinjuku');
    const twin = trip.idea.find((i) => i.title.toLowerCase() === title.toLowerCase());
    if (twin) fail(`Already on the list: ${twin.title} [${twin.id}]`);
    const data = { title, ...fields('idea', rest) };
    if (!data.category) fail(`Add category=… One of: ${CATEGORIES.map((c) => c.key).join(' ')}`);
    const id = newId(title);
    await put('idea', id, data, `Added ${title} [${id}]`);
    if (data.category !== 'event' && (data.category !== 'stay' || p.sharing)) await put('vote', `${id}.${p.id}`, { idea: id, person: p.id, value: 'want' }, `${p.name} is keen on it`);
    break;
  }
  case 'vote': {
    const p = needMe();
    const i = find('idea', args[0]);
    await put('vote', `${i.id}.${p.id}`, { idea: i.id, person: p.id, value: args[1] }, `${p.name} voted ${args[1]} on ${i.title}`);
    break;
  }
  case 'sharing': {
    const p = needMe();
    const yes = flag('sharing', args[0] ?? '');
    await put('person', p.id, { sharing: yes }, yes ? `${p.name} wants to share a place` : `${p.name} has somewhere to stay already`);
    break;
  }
  case 'plan': {
    const i = find('idea', args[0]);
    if (!args[1]) fail('Which day? plan <idea> 2027-03-08 19:00');
    const { change, unbook } = move(i, args[1], args[2] ?? (i.date === args[1] ? i.time : null) ?? null);
    await put('idea', i.id, change, `${i.title} is on ${args[1]} ${args[2] ?? ''}`);
    if (unbook) console.log(`! It was booked by ${nameOf(i.bookedBy)} for ${long(i.date)} ${i.time ?? ''}. That booking has been cleared: tell them, or put it back with "book ${i.id} done" if it moved too.`);
    break;
  }
  case 'unplan': {
    const i = find('idea', args[0]);
    const { change, unbook } = move(i, null, null);
    await put('idea', i.id, change, `${i.title} is off the calendar`);
    if (unbook) console.log(`! It was booked by ${nameOf(i.bookedBy)}, who may need to cancel.`);
    break;
  }
  case 'book': {
    const p = needMe();
    const i = find('idea', args[0]);
    if (i.category === 'stay' && args[1] === 'done') {
      const people = votesFor(trip, i.id).want;
      if (!i.from || !i.to) fail(`Set the dates first: set idea ${i.id} from=2027-03-06 to=2027-03-12`);
      if (!people.length) fail('Nobody is down as keen on it. Vote first, so it knows who is staying there.');
      await put('stay', i.id, { name: i.title, from: i.from, to: i.to, people, ...(i.area ? { area: i.area } : {}), ...(i.link ? { link: i.link } : {}) }, `${i.title} is booked for ${names(people)}. Someone missing? set stay ${i.id} people=a,b`);
      break;
    }
    if ((args[1] ?? 'me') === 'me') await put('idea', i.id, { booker: p.id, needsBooking: true }, `${p.name} will book ${i.title}`);
    else if (args[1] === 'done') await put('idea', i.id, { bookedBy: p.id, bookingNote: args[2] ?? null }, `${i.title} is booked`);
    else fail('Use: book <idea> me, or book <idea> done "Table for 4"');
    break;
  }
  case 'coming': {
    const p = needMe();
    const i = find('idea', args[0]);
    await put('rsvp', `${i.id}.${p.id}`, { idea: i.id, person: p.id, value: args[1], ...(i.date ? { date: i.date } : {}) }, `${p.name}: ${args[1]} for ${i.title}`);
    break;
  }
  case 'comment': {
    const p = needMe();
    const i = find('idea', args[0]);
    await put('comment', newId('c'), { idea: i.id, person: p.id, text: args[1] }, `Commented on ${i.title}`);
    break;
  }
  case 'photo': {
    const i = find('idea', args[0]);
    let src = args[1] ?? fail('Which picture? Give an https:// address or a file.');
    if (!/^https?:/i.test(src)) {
      if (!existsSync(src)) fail(`No file at ${src}.`);
      ({ src } = await call('POST', '/api/photo', new Uint8Array(readFileSync(src))));
    }
    await put('photo', `${i.id}.${newId('p')}`, { idea: i.id, src, ...(args[2] ? { link: args[2] } : {}) }, `Added a picture of ${i.title}`);
    break;
  }
  case 'done':
  case 'undone': {
    const p = needMe();
    const t = find('todo', args[0]);
    const id = `${t.id}.${t.who === 'each' ? p.id : 'all'}`;
    if (cmd === 'done') await put('tick', id, { todo: t.id, person: p.id }, `Ticked off ${t.title}`);
    else {
      await call('DELETE', `/api/items/tick/${id}`);
      console.log(`✓ Unticked ${t.title}`);
    }
    break;
  }
  case 'set': {
    const [kind, id, ...rest] = args;
    if (!KINDS.includes(kind)) fail(`Kinds: ${KINDS.join(', ')}.`);
    if (!id) fail('Use: set <kind> <id|new> field=value ...');
    if (kind === 'days') fail('Use the days command for that.');
    const data = fields(kind, rest);
    if (id !== 'new' && !['vote', 'rsvp', 'tick'].includes(kind) && !trip[kind].some((i) => i.id === id)) fail(`No ${kind} has the id "${id}". Use "new" to add one.`);
    const real = id === 'new' ? newId(data.title ?? data.name ?? kind) : id;
    await put(kind, real, data, `Saved ${kind} ${real}`);
    break;
  }
  case 'deleted':
    for (const i of items.filter((x) => x.deletedAt && !['vote', 'rsvp', 'tick'].includes(x.kind))) console.log(`  ${i.kind} ${i.id}: ${i.title ?? i.name ?? i.text ?? ''}`);
    break;
  case 'delete':
    if (!args[1]) fail('Use: delete <kind> <id>');
    await call('DELETE', `/api/items/${args[0]}/${args[1]}`);
    console.log(`✓ Deleted. Undo with: pnpm trip restore ${args[0]} ${args[1]}`);
    break;
  case 'restore':
    if (!args[1]) fail('Use: restore <kind> <id>');
    await call('PUT', `/api/items/${args[0]}/${args[1]}?restore=1`);
    console.log('✓ Restored');
    break;
  default:
    fail(`No command "${cmd}".\n\n${HELP}`);
}
