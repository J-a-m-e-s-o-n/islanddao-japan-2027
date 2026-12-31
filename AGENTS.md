# IslandDAO Japan 2027 — instructions for agents

A static Astro site holding one friend group's plan for IslandDAO in Tokyo,
1–19 March 2027. Several people contribute, most of them through an agent like
you. This is our own plan, not an official IslandDAO site.

This file is what you need to change the plan. Read
[`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) **before touching any code**
under `src/lib`, `src/components`, `src/pages` or `scripts`.

## Ground rules

1. **Only add what a person chose.** Never invent places, bookings, lodging,
   flights, prices, opening hours or coordinates to make the page look fuller.
   If your user asks for suggestions, propose them in chat and commit only the
   ones they pick. Empty is an honest state here.
2. **Look before you add.** Pull `main`, search `src/content/` for the place,
   and check open PRs. Someone may have added it already.
3. **One topic per branch and PR.** Branch from an up-to-date `main`; never
   push to `main` directly, because merging is publishing.
4. **Leave other people's entries alone** unless your user asked for that
   change. Add a new file rather than editing a shared one where you can.
5. **Assume everything here is public.** No confirmation numbers, room or door
   codes, passport details, phone numbers, wallet addresses or private
   addresses — in files, commit messages or PRs. Don't add a teammate's travel
   details unless they agreed to it.
6. **`pnpm check` must pass before you open a PR.** It is the build plus a
   failure on any content warning, and CI runs the same thing.

## The usual job

```bash
git switch main && git pull
git switch -c add-ramen-places     # name it after the change
corepack enable && pnpm install    # first time only; needs Node 22.13+
# …edit files in src/content/…
pnpm check
git add -A && git commit -m "Add three ramen places in Shinjuku"
git push -u origin HEAD            # then open a PR into main
```

`pnpm dev` serves the site at http://localhost:4321. The pages are `/` (cover),
`/overview/` (editable timeline) and `/map/<city>/` (places, with a map).

## Which file?

| Your user wants to…                          | Do this                                                      | Needs group agreement? |
| -------------------------------------------- | ------------------------------------------------------------ | ---------------------- |
| Suggest a restaurant, sight, bar, shop…      | New file in `src/content/stops/`, no `date`                  | No                     |
| Record a reservation or ticket               | Same, with `date` (and `time`)                               | No                     |
| Suggest a day trip                           | New file in `src/content/daytrips/`, no `date`               | No                     |
| Pin a day trip to a day                      | Set its `date`                                               | Yes                    |
| Add or move a stay (Kyoto after the event…)  | `src/content/segments/`, or the timeline                     | Yes                    |
| Record lodging or flights                    | `lodging` / `arrive` / `depart` on the segment               | Only the people on it  |
| Float a different overall schedule           | A proposal, from the timeline's COMPARE view                 | No — that's the point  |
| Change the trip's dates                      | `src/lib/trip.ts`, in a PR of its own                        | Yes                    |

"Needs group agreement" means: ask your user whether the others have agreed,
and say so in the PR.

## Places — `src/content/stops/<slug>.md`

One file per place, so two people adding places never conflict.

```markdown
---
title: Name of the place            # required
city: Tokyo                         # required — must exactly match a stay's
                                    #   `city`, or a day trip's name/`cities`
category: food                      # required — see the list below
date: 2027-03-08                    # only for a booking; leave out for an idea
time: "19:00"                       # optional, 24h, QUOTES REQUIRED
link: https://example.com/          # optional — official site or booking page
lat: 35.0000                        # optional, but the best thing you can add:
lng: 139.0000                       #   it puts a pin on the map
---

One or two short sentences: why it's worth going, any booking tip.
```

- **Categories:** `coffee` `food` `bar` `market` `shop` `temple` `shrine`
  `museum` `view` `walk` `hike` `onsen` `sight` `activity` `stay` `travel`
- **No date = idea, date = booking.** Don't put a date on something nobody has
  booked. A dated place attaches to whichever stay covers that day.
- **No markdown links in the body.** The whole row is already a link and a
  nested one breaks the page. Use `link:`.
- **Coordinates come from a source, not from memory.** In Google Maps,
  right-click the spot and the first menu item is `lat, lng`. If you can't look
  it up, leave both out and say so.
- **No extra fields.** Unknown keys are dropped without an error.
- A row opens Google Maps if it has coordinates, otherwise `link`.

## Day trips — `src/content/daytrips/<slug>.md`

An outing from a base, sleeping back at the base.

```markdown
---
name: Kamakura                      # required — must be unique across the site
parent: Tokyo                       # required — must match a stay's `city`
date: 2027-03-13                    # optional — must fall inside that stay
cityJa: "鎌倉"                       # optional
cities:                             # only for a combined outing: every town it
  - Kamakura                        #   covers, which places can then use as
  - Enoshima                        #   their `city`
there:                              # optional, same shape as `arrive` below
  - mode: train
    text: JR Yokosuka Line · Tokyo → Kamakura
---

Notes.
```

Places in the day trip's town appear on the base's map page.

## Stays — `src/content/segments/NN-<slug>.md`

One file per contiguous stay. These are the bars on the timeline.

```markdown
---
city: Tokyo
cityJa: "東京"                       # optional
start: 2027-03-01
end: 2027-03-19                     # last FULL day — checkout is the day after
travelHours: 2.5                    # optional — hours from the previous stay;
                                    #   never on the first one
lodging:                            # only once it's real
  name: Hotel name
  area: Shibuya, by the station     # optional — never a private address
  link: https://example.com/        # optional
arrive:                             # one entry per person or group
  - mode: flight                    # flight train local bus ferry car walk
    text: Sam · SFO → Haneda
    service: AA 190                 # optional
    hours: 11                       # optional
    departs: 2027-02-27             # optional, date only
    arrives: 2027-02-28             # optional, date only
    leaves: "11:30"                 # optional, local time, QUOTES REQUIRED
    lands: "15:00"                  # optional, local time, QUOTES REQUIRED
depart:                             # same shape, last stay only
  - mode: flight
    text: Sam · Haneda → SFO
---

Notes.
```

- Stays must not overlap, and must sit inside the window in `src/lib/trip.ts`.
- Days no stay covers show as hatched TRAVEL bars. That is how to say "in
  transit" or "undecided"; there is no flag for it.
- Coming back to a city is just another file with the same `city`. Its places
  and day trips stay with the first one.
- Renaming a stay's `city` strands every place and day trip that names it.
  Update them in the same PR; `pnpm check` lists any you missed.
- **Lodging, flights and photos are stored but not drawn on the site.** Don't
  tell your user they'll see them on the page.

## The timeline (`/overview/`)

People can drag the plan around in a browser. Nothing is saved to the repo
until someone exports it:

1. Open `/overview/` with an up-to-date plan. **If a banner says the committed
   plan changed, press RESET first.**
2. Edit, then press **EXPORT**. It downloads `islanddao-japan-2027-content.txt`.
3. On a fresh branch: `pnpm plan:apply <that file>`
4. **Read `git diff`.** Anything your user didn't mean to change is a
   teammate's work being undone — restore it. Pass on any `WARNINGS` at the top
   of the exported file.
5. `pnpm check`, commit, PR.

You don't need the browser to change the plan: editing the files directly is
equivalent, and gives a smaller diff.

**Proposals** are alternative schedules, all stored in one machine-written
file, `src/content/proposals.md`. Never edit it by hand. If it conflicts in a
merge, don't resolve it line by line: take `main`'s version, then have your user
redo their proposal in the browser and export again.

## When something fails

- **`matched no segment`** — a place's `city` has a typo, or its `date` is
  outside every stay.
- **`names parent … which matches no segment city`** — same, for a day trip.
- **`duplicate section slug(s)`** — a day trip shares a name with a city or
  another day trip.
- **`export is not lossless`** — usually two stays that overlap. If none do and
  it's `pnpm dev` complaining, restart it; its cache is stale.
- **A deleted file still shows up in `pnpm dev`** — stop the server, run
  `rm -rf .astro node_modules/.astro`, start it again.
- **Conflict in a segment file** — keep both people's lines.

Never get a check to pass by deleting someone else's entry, loosening the
schema, or editing `scripts/check.mjs`.
