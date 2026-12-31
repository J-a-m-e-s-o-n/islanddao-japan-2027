#!/usr/bin/env node
/**
 * The trip from the command line, for agents and anyone who prefers it.
 * Talks to the same live plan as the website. `pnpm trip help` lists commands.
 */
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { bestDays, everyoneDays, going, nudges, settlements, todoState, toTrip, votesFor } from '../src/lib/trip.ts';
import { long, range, runs, todayInJapan } from '../src/lib/dates.ts';
import { KINDS, SCHEMAS, SLOTS, CATEGORIES } from '../src/lib/schema.ts';

if (existsSync('.env')) process.loadEnvFile('.env');

const HELP = `Usage: pnpm trip <command>

Look
  show                              Who's in town, the plan, open ideas, to-dos, money
  ideas                             Every idea with votes and its best days
  json [kind]                       Raw data
  fields [kind]                     What can be set on each kind of item

Change (as the person in TRIP_ME)
  days <from> <to> [in|maybe|out]   e.g. days 2027-03-01 2027-03-12
  idea "<title>" [field=value ...]  e.g. idea "Ramen place" category=food area=Shinjuku
  vote <idea> <want|maybe|pass>
  plan <idea> <date> [HH:MM]        Put an idea on the calendar
  unplan <idea>
  coming <idea> <going|out>
  comment <idea> "<text>"
  done <to-do>                      Tick it off (undo: undone <to-do>)

Anything else
  set <kind> <id|new> field=value ...    Lists: split=a,b   Clear: field=   Text with = is fine
  delete <kind> <id>                     Restorable: restore <kind> <id>

<idea> and <to-do> can be an id or part of the title.
Set TRIP_URL, TRIP_PASSCODE and TRIP_ME in .env (see .env.example).`;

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
const code = process.env.TRIP_PASSCODE;

const shapeOf = (kind) => SCHEMAS[kind].shape ?? SCHEMAS[kind].innerType().shape;
if (cmd === 'fields') {
  for (const k of args[0] ? [args[0]] : KINDS) {
    if (!KINDS.includes(k)) fail(`There's no "${k}". Kinds: ${KINDS.join(', ')}.`);
    console.log(`${k}: ${Object.entries(shapeOf(k)).map(([f, t]) => (t.isOptional() ? `${f}?` : f)).join(', ')}`);
  }
  console.log(`\nidea.category: ${CATEGORIES.map((c) => c.key).join(' ')}\nidea.slot: ${SLOTS.map((s) => s.key).join(' ')}\nidea.closed: weekdays, 0 = Sunday, e.g. closed=1,2\ntodo.who: a person id, or "each" for everyone separately`);
  process.exit(0);
}
if (!base || !code) fail('Set TRIP_URL and TRIP_PASSCODE in .env first. See .env.example.');
if (!/^https:\/\//.test(base) && !/^http:\/\/(localhost|127\.0\.0\.1)(:|$)/.test(base)) fail('TRIP_URL must start with https://, or the passcode would be sent unprotected.');

let me;
async function call(method, path, body) {
  let res;
  try {
    res = await fetch(base + path, {
      method,
      // A redirect could hand the passcode to another site.
      redirect: 'error',
      headers: { authorization: `Bearer ${code}`, 'content-type': 'application/json', ...(me ? { 'x-trip-person': me.id } : {}) },
      body: method === 'GET' ? undefined : JSON.stringify(body ?? {}),
    });
  } catch (e) {
    fail(`Couldn't reach ${base}: ${e.cause?.message ?? e.message}`);
  }
  const data = await res.json().catch(() => null);
  if (!data) fail(`${base} answered ${res.status} with something that isn't the planner. Use the site's main address, not a preview link.`);
  if (!res.ok) fail(data.error);
  return data;
}

const { items } = await call('GET', '/api/trip');
const trip = toTrip(items);
const today = todayInJapan();
const nameOf = (id) => items.find((i) => i.kind === 'person' && i.id === id)?.name ?? 'someone removed';
const names = (ids) => ids.map(nameOf).join(', ') || 'nobody';
const who = process.env.TRIP_ME?.trim();
if (who) {
  const hits = trip.person.filter((p) => p.id === who || p.name.toLowerCase() === who.toLowerCase());
  if (hits.length > 1) fail(`Two people are called ${who}. Set TRIP_ME to an id: ${hits.map((p) => p.id).join(', ')}`);
  me = hits[0];
}
const needMe = () => me ?? fail(`${who ? `Nobody called "${who}" is on the trip.` : 'TRIP_ME is not set in .env.'} People: ${names(trip.person.map((p) => p.id))}. Join on the website first.`);
const find = (kind, q) => {
  if (!q) fail(`Which ${kind}?`);
  const exact = trip[kind].find((i) => i.id === q);
  if (exact) return exact;
  const hits = trip[kind].filter((i) => i.title.toLowerCase().includes(q.toLowerCase()));
  if (hits.length === 1) return hits[0];
  fail(hits.length ? `"${q}" matches several: ${hits.map((h) => `${h.title} (${h.id})`).join('; ')}` : `No ${kind} matches "${q}".`);
};
const newId = (s = '') => `${s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32).replace(/-+$/, '') || 'x'}-${randomBytes(3).toString('hex')}`;

const LISTS = { closed: Number, split: String, people: String };
const NUMBERS = ['yen', 'cost', 'line'];
const FLAGS = ['needsBooking', 'settle'];
function fields(kind, pairs) {
  const out = {};
  for (const p of pairs) {
    const at = p.indexOf('=');
    if (at < 1) fail(`"${p}" should look like field=value.`);
    const k = p.slice(0, at);
    const v = p.slice(at + 1);
    if (!Object.hasOwn(shapeOf(kind), k)) fail(`${kind} has no field "${k}". Fields: ${Object.keys(shapeOf(kind)).join(', ')}.`);
    if (v === '') out[k] = null;
    else if (LISTS[k]) out[k] = v.split(',').map((x) => LISTS[k](x.trim()));
    else if (NUMBERS.includes(k)) out[k] = Number(v);
    else if (FLAGS.includes(k)) out[k] = v === 'true' || v === 'yes';
    else out[k] = v;
  }
  // People can be written as names.
  const person = (x) => trip.person.find((p) => p.id === x || p.name.toLowerCase() === String(x).toLowerCase())?.id ?? x;
  for (const k of ['person', 'paidBy', 'bookedBy', 'who']) if (typeof out[k] === 'string') out[k] = person(out[k]);
  for (const k of ['split', 'people']) if (out[k]) out[k] = out[k].map(person);
  return out;
}
const put = async (kind, id, data, said) => {
  await call('PUT', `/api/items/${kind}/${id}`, data);
  console.log(`✓ ${said}`);
};

const ideaLine = (i) => {
  const v = votesFor(trip, i.id);
  return `${i.title}  [${i.id}]\n    ${[i.category, i.area, i.date && `${long(i.date)} ${i.time ?? ''}`.trim(), i.bookedBy ? 'booked' : i.needsBooking && 'NEEDS BOOKING'].filter(Boolean).join(' · ')}\n    keen: ${names(v.want)} · maybe: ${names(v.maybe)} · pass: ${names(v.pass)} · not voted: ${names(v.waiting)}`;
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
    for (const s of trip.stay) console.log(`  ${long(s.from)} to ${long(s.to)}: ${s.name}${s.area ? `, ${s.area}` : ''}  [${s.id}]`);
    console.log('\nPLAN');
    for (const i of trip.idea.filter((x) => x.date).sort((a, b) => (a.date + (a.time ?? '99')).localeCompare(b.date + (b.time ?? '99')))) {
      console.log(`  ${long(i.date)} ${i.time ?? ''} ${i.title}${i.bookedBy ? ' (booked)' : i.needsBooking ? ' (NEEDS BOOKING)' : ''} · going: ${names(going(trip, i).going)}  [${i.id}]`);
    }
    console.log('\nIDEAS WITHOUT A DAY');
    for (const i of trip.idea.filter((x) => !x.date)) console.log(`  ${ideaLine(i).replace(/\n/g, '\n  ')}`);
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
      if (!i.date) for (const d of bestDays(trip, i, today, 3)) console.log(`    fits ${long(d.date)}: ${names(d.here)}${d.maybe.length ? ` (maybe ${names(d.maybe)})` : ''}${d.clashes.length ? ` · clashes with ${d.clashes.join(', ')}` : ''}`);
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
    const cur = trip.days.find((d) => d.id === p.id)?.days ?? {};
    await put('days', p.id, { days: { ...cur, ...Object.fromEntries(range(from, to).map((d) => [d, mark])) } }, `${p.name}: ${mark} ${runs(range(from, to))}`);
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
    if (data.category !== 'event') await put('vote', `${id}.${p.id}`, { idea: id, person: p.id, value: 'want' }, `${p.name} is keen on it`);
    break;
  }
  case 'vote': {
    const p = needMe();
    const i = find('idea', args[0]);
    await put('vote', `${i.id}.${p.id}`, { idea: i.id, person: p.id, value: args[1] }, `${p.name} voted ${args[1]} on ${i.title}`);
    break;
  }
  case 'plan': {
    const i = find('idea', args[0]);
    if (!args[1]) fail('Which day? plan <idea> 2027-03-08 19:00');
    await put('idea', i.id, { date: args[1], ...(args[2] ? { time: args[2] } : {}) }, `${i.title} is on ${args[1]} ${args[2] ?? ''}`);
    break;
  }
  case 'unplan': {
    const i = find('idea', args[0]);
    await put('idea', i.id, { date: null, time: null }, `${i.title} is off the calendar`);
    break;
  }
  case 'coming': {
    const p = needMe();
    const i = find('idea', args[0]);
    await put('rsvp', `${i.id}.${p.id}`, { idea: i.id, person: p.id, value: args[1] }, `${p.name}: ${args[1]} for ${i.title}`);
    break;
  }
  case 'comment': {
    const p = needMe();
    const i = find('idea', args[0]);
    await put('comment', newId('c'), { idea: i.id, person: p.id, text: args[1] }, `Commented on ${i.title}`);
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
