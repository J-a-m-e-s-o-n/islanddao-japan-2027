# How the code works

Read this before changing anything outside `src/content/`. For adding to the
plan, [`AGENTS.md`](../AGENTS.md) is enough.

A static Astro site with no backend, hosted on GitHub Pages. All state is
markdown in `src/content/`; the site derives itself from it at build time.

## Pages

- **`/`** (`src/pages/index.astro` → `Hero`) — the cover. One viewport, no
  scroll, no map.
- **`/overview/`** (`src/pages/overview.astro` → `PlanBoard` → `PlanTimeline`)
  — the editable timeline. The only page owned by JavaScript: it renders
  nothing without it, by design.
- **`/map/<city>/`** (`src/pages/map/[city].astro`) — one page per stay: its
  places beside a map. Must stay readable with JavaScript off.
- **`404.astro`**

**Every internal link goes through `url()` in `src/lib/url.ts`.** GitHub Pages
serves a project repo under `/<repo>/`, so a bare `href="/overview/"` works
locally and 404s in production. Keep the trailing slash on page paths. To test:
`BASE_PATH=/some-repo pnpm build`.

**Only `/map/<city>/` may load Google Maps.** Map loads are what the quota
counts, so the cover and the timeline must never instantiate one.

## Dates — `src/lib/trip.ts`

`EVENT` is IslandDAO's announced dates and is what the cover prints. `TRIP` is
the window the timeline covers, one travel day wider on each side. Both are
code, not content, so they survive an empty itinerary.

- The stops tile `TRIP` exactly. Dragging a boundary moves a day between
  neighbours and never changes the length. No export writes to this file.
- Keep a gap at each end. Stops are inserted at the boundary between two bars,
  so a single bar covering the whole window offers nowhere to insert one.
- Changing `TRIP` makes every browser discard its local edits, and fails the
  build while `proposals.md` holds schedules from the old window.
- All date arithmetic is UTC. Content dates are date-only; a datetime would be
  read in the build machine's timezone and shift the day.

## Content collections — `src/content.config.ts`

`segments` (stays), `daytrips` and `stops` (places). zod validates them at build
time and **strips unknown keys silently**. `buildItinerary` in
`src/lib/itinerary.ts` joins them:

- Dated stops attach to the stay whose range contains the date. Undated ones
  attach by `city`, to a stay or to a day trip's `cities` (default: its name).
- Day-trip places are folded into the base's map page.
- A city visited twice gets numbered slugs (`tokyo`, `tokyo-2`). Read
  `SegmentItinerary.slug`; never call `citySlug(city)` for a stay. Only the
  first stay in a city claims its ideas and day trips.
- City and day-trip slugs share one namespace, and a collision fails the build.
- Anything that matches nothing is a `[itinerary]` warning, which
  `scripts/check.mjs` turns into a failure.

Lodging, `arrive`/`depart`/`there`/`back` legs, hero photos and taglines are
validated and survive export, but nothing draws them. There is no per-day travel
flag: a travel day is a day no stay covers.

## The timeline and the export loop

1. **Seed** (`src/lib/plan/seed.ts`). `seedDoc` turns the content into a
   `TripDoc` at build time; `seedProposals` decodes `proposals.md`.
2. **Edit.** `PlanTimeline` keeps a `PlanStore` in `localStorage` under
   `STORE_KEY` (`variants.ts`).
3. **Export** (`export.ts`). `exportStore` renders the main schedule as
   markdown, the others as `proposals.md`, and lists deletions and warnings.
4. **Apply.** `pnpm plan:apply` writes the bundle to disk. It refuses any path
   outside `src/content/**.md`, because the bundle is a downloaded file.

What must stay true, or people lose work:

- **Nodes carry raw file text (`source`), not parsed values.** Export re-sets
  only the keys the editor owns. Rebuilding frontmatter from parsed data would
  drop comments, formatting and unknown keys.
- **The editor never edits `source`.** That is what lets `exportStore` swap in
  the committed text before writing (`withCommittedSources`), so an export can't
  revert notes, lodging or flights a teammate merged while a browser held an
  older copy. The stale banner doesn't cover this: `hashDoc` ignores file text.
- **A missing file is only a deletion when the schedule isn't stale.** From an
  older plan, "missing" may mean a teammate just added it, so export warns and
  leaves it alone.
- **An untouched plan exports byte-identical.** `seedDoc` asserts this on every
  build. If it fires after a content edit, fix the emitter or the overlap; don't
  reformat content to suit it. `setKey` leaves a key alone when it already
  means the new value, so quotes and inline comments are safe.
- **`proposals.md` is machine state.** It's asserted byte-stable too, and a
  malformed one fails the build rather than being dropped.
- **Bump `STORE_KEY`** whenever the shape of `TripDoc` or `PlanStore` changes.

### Files

- `doc.ts` — the `TripDoc` type and every edit, as pure functions. Anything that
  shortens a stop must call `clampToLength`. Commit edits through the updater
  form (`commit((d) => …)`), or two in one render lose the first.
- `variants.ts` — the store: which schedules exist and which one is main. Being
  main decides what EXPORT writes as markdown, never what may be edited.
- `frontmatter.ts` — edits top-level keys as text. `hours.ts` — durations.
- `PlanTimeline.tsx` — store, selection, persistence, header. `sel` always names
  a node in the main schedule and is re-resolved every render.
- `PlanTrack.tsx` — one draggable track, used by PLAN and by every COMPARE row.
  Drag listeners go on `window` and read live values through refs. A boundary's
  `+` must stay inside `.pl-handle`'s box, and `.pl-zone` must stay z-auto, or
  the buttons become unreachable.
- `ComparePane.tsx` — one compact row per schedule, with no detail pane. Its
  gutter width is duplicated in `.pl-cmp-gutter`; keep them equal.
- `DetailPane.tsx` — below the PLAN track. Links to the stay's map page, which
  exists only for committed stays.
- `PlanBoard.astro` — mounts the island and holds all its CSS, `is:global`
  because island DOM sits outside Astro's style scoping.

`/map/<city>/` links back to `/overview/#<city>`, and the timeline reads that
hash on load. Keep both ends in step.

## Map pages

`Filters.tsx` and `MapSlot.tsx` never render content; they toggle and highlight
rows Astro already rendered. Their contract is
`#<slug>` ⊃ `.idea[data-id][data-group]`.

- The row element *is* the `<a>`. A link inside one is invalid HTML and breaks
  the row out of its section, which is why place descriptions can't contain
  links.
- With no API key, or if Google fails, the map falls back to a pin chart drawn
  from real coordinates. A dead map must never break the page.
- Emoji live in `src/lib/categories.ts` and `src/lib/travel.ts`, never in
  content.

## Style

Two looks that don't mix. The cover and map pages are **paper**: EB Garamond,
Caveat, Karla, tape and tilt, with shared marks in `Base.astro`. The timeline is
a **tool**: Sora, Space Mono, blue accent, every rule prefixed `.pl-`.

`Yuji Syuku` is requested with only the characters used by `cityJa` values, so
there is nothing to keep in sync. Any animation needs a
`prefers-reduced-motion` reset. Empty states should say they're empty.

## Tooling

pnpm is pinned in `package.json`; `pnpm-workspace.yaml` explains each setting.

- Package versions younger than 7 days won't resolve. That's deliberate.
- Install scripts are blocked.
- `sharp` is a direct dependency because pnpm would otherwise not expose it to
  Astro's image build.
- The `vite` override keeps `pnpm dev` working with `@astrojs/react`.

`.github/workflows/check.yml` runs `pnpm check` on pull requests.
`deploy.yml` builds and publishes `main`, taking the URL from the repo's Pages
settings. Its build job must declare `environment: github-pages`, or the Maps
credentials resolve to empty strings without an error.
