/** The calendar feed people subscribe to from Google or Apple Calendar. */
import { addDays, daysBetween } from './dates.ts';
import { going, type Trip } from './trip.ts';


const esc = (s: string) =>
  s.replace(/\\/g, '\\\\').replace(/\r?\n/g, '\\n').replace(/([,;])/g, '\\$1');

/** Lines over 75 octets must be folded, without cutting a character in half. */
function fold(line: string): string {
  const out: string[] = [];
  let cur = '';
  let size = 0;
  for (const ch of line) {
    const n = new TextEncoder().encode(ch).length;
    if (size + n > (out.length ? 74 : 75)) {
      out.push(cur);
      cur = '';
      size = 0;
    }
    cur += ch;
    size += n;
  }
  return [...out, cur].join('\r\n ');
}

const stamp = (d: Date) => d.toISOString().replace(/[-:]|\.\d{3}/g, '');
const compact = (iso: string) => iso.replace(/-/g, '');

/** Times are Japan time (UTC+9, no daylight saving), written out as UTC. */
function when(date: string, time: string | undefined, hours: number): string[] {
  if (!time) {
    return [`DTSTART;VALUE=DATE:${compact(date)}`, `DTEND;VALUE=DATE:${compact(addDays(date, 1))}`];
  }
  const start = new Date(`${date}T${time}:00+09:00`);
  return [`DTSTART:${stamp(start)}`, `DTEND:${stamp(new Date(start.getTime() + hours * 3_600_000))}`];
}

/** With `person`, leaves out plans they've said they aren't coming to. */
export function toIcs(trip: Trip, person?: string): string {
  const name = (id: string) => trip.person.find((p) => p.id === id)?.name ?? 'Someone';
  const lines = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//islanddao-japan-2027//EN',
    'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', 'X-WR-CALNAME:IslandDAO Japan',
    'X-WR-TIMEZONE:Asia/Tokyo', 'REFRESH-INTERVAL;VALUE=DURATION:PT1H',
  ];
  const event = (uid: string, updated: string, at: string[], summary: string, extra: string[]) =>
    lines.push('BEGIN:VEVENT', `UID:${uid}@islanddao-japan-2027`, `DTSTAMP:${stamp(new Date(updated))}`, ...at, `SUMMARY:${esc(summary)}`, ...extra, 'END:VEVENT');

  for (const i of trip.idea) {
    if (!i.date) continue;
    const who = going(trip, i);
    if (person && who.out.includes(person)) continue;
    const about = [
      i.bookedBy ? `Booked by ${name(i.bookedBy)}` : i.needsBooking ? 'NOT BOOKED YET' : '',
      who.going.length ? `Going: ${who.going.map(name).join(', ')}` : '',
      i.notes ?? '',
      i.link ?? '',
    ].filter(Boolean).join('\n');
    const span = i.until ? daysBetween(i.date, i.until) + 1 : 1;
    event(`idea-${i.id}`, i.updatedAt, when(i.date, i.time, 2), i.title, [
      ...(span > 1 ? [`RRULE:FREQ=DAILY;COUNT=${span}`] : []),
      ...(i.area ? [`LOCATION:${esc(i.area)}`] : []),
      ...(about ? [`DESCRIPTION:${esc(about)}`] : []),
    ]);
  }
  for (const t of trip.travel) {
    event(`travel-${t.id}`, t.updatedAt, when(t.date, t.time, 1),
      `${name(t.person)} ${t.direction === 'arrive' ? 'arrives' : 'leaves'}`, [`DESCRIPTION:${esc(t.text)}`]);
  }
  lines.push('END:VCALENDAR');
  return `${lines.map(fold).join('\r\n')}\r\n`;
}
