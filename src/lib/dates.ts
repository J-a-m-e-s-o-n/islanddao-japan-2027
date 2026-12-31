/**
 * Days are YYYY-MM-DD strings and all arithmetic is UTC, so nothing shifts for
 * someone planning from another timezone. "Today" is always today in Japan.
 */
const DAY = 86_400_000;

export const EVENT = { name: 'IslandDAO', start: '2027-03-01', end: '2027-03-19' } as const;

export const addDays = (iso: string, n: number): string =>
  new Date(Date.parse(`${iso}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);

export const daysBetween = (a: string, b: string): number =>
  Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY);

export function range(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = from; d <= to && out.length < 400; d = addDays(d, 1)) out.push(d);
  return out;
}

export const weekday = (iso: string): number => new Date(`${iso}T00:00:00Z`).getUTCDay();

export const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
const MO = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "8 Mar" */
export const short = (iso: string): string => `${+iso.slice(8)} ${MO[+iso.slice(5, 7) - 1]}`;
/** "Mon 8 Mar" */
export const long = (iso: string): string => `${WD[weekday(iso)]} ${short(iso)}`;

export const todayInJapan = (now: Date = new Date()): string =>
  new Date(now.getTime() + 9 * 3_600_000).toISOString().slice(0, 10);

/** "1–5 Mar, 8 Mar" from a sorted list of days. */
export function runs(list: string[]): string {
  const out: string[] = [];
  let start = list[0];
  for (let i = 0; i < list.length; i++) {
    if (list[i + 1] === addDays(list[i], 1)) continue;
    const end = list[i];
    out.push(
      start === end
        ? short(start)
        : start.slice(0, 7) === end.slice(0, 7)
          ? `${+start.slice(8)}–${short(end)}`
          : `${short(start)} – ${short(end)}`
    );
    start = list[i + 1];
  }
  return out.join(', ');
}

/** Fixed dates worth seeing on the calendar. Each one needs a source. */
export const ALMANAC: { date: string; label: string; source: string }[] = [
  { date: '2027-03-01', label: 'IslandDAO starts', source: 'https://islanddao.org/events/v6-japan-2027' },
  { date: '2027-03-07', label: 'Tokyo Marathon, expect road closures', source: 'https://www.marathon.tokyo/en/about/outline/' },
  { date: '2027-03-19', label: 'IslandDAO ends · first cherry blossom forecast', source: 'https://tokyocheapo.com/editorial/first-cherry-blossom-forecast-released-for-2027/' },
  { date: '2027-03-27', label: 'Cherry blossom full bloom forecast (Dec 2026 estimate)', source: 'https://tokyocheapo.com/editorial/first-cherry-blossom-forecast-released-for-2027/' },
];
