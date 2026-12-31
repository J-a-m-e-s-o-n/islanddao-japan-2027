/**
 * The parts of the trip that are settled.
 *
 * Everything else — cities, lodging, places — is content under
 * `src/content/`, and the site derives itself from whatever is there. These
 * are code because they have to survive a completely empty itinerary.
 *
 * Dates are UTC midnight to match the rest of the date handling (see the note
 * at the top of itinerary.ts). Month is 0-indexed: 2 is March.
 */

/**
 * IslandDAO itself, as announced by the organisers: Tokyo, 1–19 March 2027.
 * https://islanddao.org/events/v6-japan-2027
 * This is what the cover prints. Only change it if the organisers do.
 */
export const EVENT = {
  name: 'IslandDAO',
  start: new Date(Date.UTC(2027, 2, 1)),
  end: new Date(Date.UTC(2027, 2, 19)),
} as const;

/**
 * The days the timeline covers: the event plus one travel day either side.
 *
 * Widen this if the group decides to arrive early or travel afterwards — but
 * agree it first and do it in a PR of its own. Changing it discards every
 * unexported local edit in everyone's browser, and it fails the build until
 * `src/content/proposals.md` (if there is one) is deleted or re-exported.
 *
 * Keep at least one day outside the first and last stay: stops are inserted
 * at the boundary between two bars, so a single bar leaves nowhere to click.
 */
export const TRIP = {
  name: 'Japan',
  year: 2027,
  start: new Date(Date.UTC(2027, 1, 28)),
  end: new Date(Date.UTC(2027, 2, 20)),
} as const;

/** "IslandDAO Japan 2027" — the site title, used for <title> and nav */
export const TRIP_TITLE = `${EVENT.name} ${TRIP.name} ${TRIP.year}`;
