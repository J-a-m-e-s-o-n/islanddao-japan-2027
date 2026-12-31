# How it works

One static page, a small API, and a Redis database. ⚠️ marks what loses or leaks
people's data if it's changed carelessly.

```
src/lib/      what a trip is: schemas, dates, and everything derived from them
src/server/   storage, accounts, and the only code that writes
src/pages/    index.astro (the page) and api/ (the server)
src/app/      the React app
scripts/trip.mjs   the command agents use; goes through the same API
```

## Data

Every item has a `kind` and an `id`, and a schema in `src/lib/schema.ts` that the
site, API and command all share. To add a field, add it there; to add a feature,
prefer a new kind.

- ⚠️ **One thing per item.** Votes, RSVPs and to-do ticks are separate items with
  the id `<parent>.<person>`, not lists on their parent, so two people acting at
  once can't overwrite each other. Don't turn them into lists.
- ⚠️ **Writes are compare-and-set** (`save` in `src/server/items.ts`). A change
  sends only the fields it touches. The server merges them onto the latest copy
  and retries if someone got there first. `null` clears a field. Someone's days
  merge day by day.
- ⚠️ **Forms send only what changed** since they opened (`changed` in
  `src/app/client.ts`). Sending every field would undo whatever friends edited
  while the form was open.
- **Saving twice must be harmless.** A form keeps one id while it's open
  (`useFormId`), and "Mark paid" gets its id from the debt, so a retry or two
  people pressing at once is still one item.
- **A plan that moves drops its booking and RSVPs** (`move` and `going` in
  `src/lib/trip.ts`): they were for the old day.
- **Deleting hides an item**, so it can be restored. Erasing is separate, final,
  and also scrubs the activity log.
- ⚠️ **Existing data must keep validating.** New fields are optional. Tightening
  a rule makes older items impossible to edit.
- Links must be http(s): they become `href`s, and `javascript:` is a valid URL.
- Dates are `YYYY-MM-DD` strings for the day in Japan, with arithmetic in UTC
  (`src/lib/dates.ts`). "Today" is Japan's today. Never use local-time `Date`.

## Storage

`src/server/store.ts` has one interface and two versions: Upstash Redis over REST
in production, and a JSON file in `.data/` for `pnpm dev`.

- ⚠️ **Keys start with `VERCEL_ENV`**, because previews share the production
  database. Without that, trying a branch would edit the real trip. Changing the
  prefix makes the current trip disappear from the site.
- ⚠️ A cut-off reply from the database is an error, never an empty trip.
- There's no fallback in production. Vercel's disk is temporary, so with no
  database the site refuses to start instead of losing what people type.

- **Uploaded pictures** are shrunk in the browser. The server takes out what cameras
  hide in them, like the location. They're kept as base64 in their own hash so reading the trip
  stays quick. A `photo` item says which idea one belongs to. Erasing the idea
  erases them.
- **Places to stay** are ideas with the category `stay`, so they get votes, comments
  and pictures like any other. Booking one saves a `stay` with the same id. Only
  `stay` items count as a bed for the night.

## Access

`src/server/accounts.ts` and `src/server/auth.ts`. An account is a person on the
trip plus a password. A browser gets a cookie, an agent sends its person's key as a
bearer token. Both say who it is, so changes are always under the right name.
Everyone with an account can read and change everything.

- ⚠️ **Every API route calls `gate`** before touching data, apart from signing in,
  making an account, and the calendar feed, whose address contains its own secret.
- ⚠️ **Accounts are kept apart from the trip**, in their own hash. `/api/trip` sends
  every item to everyone, so a password hash must never become an item.
- The page is public and static, so it must never contain trip data.
- Signing up with a name a friend added, and nobody has claimed, takes that person
  over. Until then anyone who can make an account could.
- Cookies and keys aren't stored. They're signed with a secret made on first use and
  a stamp on the account. A new password means a new stamp, which ends them all.
  Taking someone off the trip shuts them out until they're put back.
- Any friend can reset a password, and it shows in Activity. An agent can't.
- Twenty wrong guesses block that address for ten minutes, and a hundred block that
  name, counted before they're checked.
- Cookie writes need an `x-trip` header, which other sites can't send.
- `TRIP_PASSCODE` is optional: a code needed to make an account. One that's too
  short refuses everything.

## The app

`src/app/client.ts` holds the page's copy of the trip. Changes show immediately,
go to the server one at a time, and roll back with a message if refused. Forms
stay open until the save has worked. It checks for
other people's changes every 12 seconds, and ignores an answer that's older than
something just changed here. The last copy is kept in `localStorage` for offline
reading and cleared on sign-out. `public/sw.js` keeps the page itself available
offline and never touches `/api`. It replaces its saved page only once every file
that page needs is saved too.

Everything worked out from the data is a tested pure function in
`src/lib/trip.ts`: overlaps, best days, who's coming, balances, and what's
waiting on you. Put new logic there, not in components.

## Look

Tokyo station signs. White signs on platform grey, black type, exit-sign yellow
for the thing to press. Each person is a metro line: a colour and a lettered
badge. Days when everyone's in town are drawn as an interchange. Colour only ever
means a person, apart from yellow (act), amber (needs attention) and red
(problem), and nothing relies on colour alone.

## Checks

`pnpm check` runs types, the build, then the tests. `test/deployed.test.ts` runs
the actual function Vercel would, against a real Redis.
