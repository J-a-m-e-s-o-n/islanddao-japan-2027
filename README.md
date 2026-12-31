# IslandDAO Japan 2027 🇯🇵

Our group's plan for **IslandDAO in Tokyo, 1–19 March 2027**: where we are each
day, places to go, day trips and reservations. It's a website built from small
text files in this repo. You change a file, open a pull request, and
once it's merged the site updates.

This is our own trip plan, not an official IslandDAO site. For the event itself
see [islanddao.org](https://islanddao.org/events/v6-japan-2027).

## Start here: point your agent at it

You don't need to know the codebase, or how to code. Open Claude Code (or
Codex, Cursor, whichever you use) and paste this, with the repo's URL and your
own request:

> Clone `<this repo's URL>` and read AGENTS.md. I'm one of the people on this
> trip. I'd like to **add a ramen place in Shinjuku called ___**. Make the
> change on a new branch, run `pnpm check`, and open a pull request.

Other things you can ask for:

- "What's planned so far, and what's still undecided?"
- "Add these five places from my Google Maps list: …"
- "I've booked dinner at ___ on March 8 at 7pm. Add it."
- "Suggest three day trips from Tokyo. I'll pick which ones to add."
- "Add my flight: landing at Haneda on Feb 28 at 3pm."
- "Review the open pull requests and tell me what changed."

Claude Code reads [`CLAUDE.md`](CLAUDE.md) automatically, and most other agents
read [`AGENTS.md`](AGENTS.md). Both hold the same instructions, so everyone's
agent follows the same rules.

**You need** write access to this repo (ask whoever shared it with you) and an
agent that can use your GitHub account. To run the site yourself you also need
[Node](https://nodejs.org) 22.13 or newer.

## How we work together

- **Add ideas freely.** A place or a day trip without a date is only a
  suggestion. Nobody needs to approve the idea first.
- **Agree before changing the shared plan.** That means dates, which cities
  we stay in, and which day a day trip happens. Open an issue or raise it in the
  group chat, then make the PR.
- **Not sure? Make a proposal.** The timeline's COMPARE view holds alternative
  schedules side by side, so you can show an idea without touching the main
  plan.
- **Keep pull requests small**, one topic each. Merge yours once the check is
  green, and get someone else's OK first if it changes the shared plan.
- **Merging publishes.** The site redeploys on every merge to `main`.

### ⚠️ Treat this repo as public

Don't commit confirmation numbers, room or door codes, passport details, phone
numbers, wallet addresses, or the address of a private rental. Git keeps history,
so deleting something later doesn't remove it. Only add someone else's travel
dates if they're fine with it.

## What's on the site

| Page           | What it shows                                                                  |
| -------------- | ------------------------------------------------------------------------------ |
| `/`            | The cover                                                                      |
| `/overview/`   | The timeline: every day, where we are, and day trips. You can edit it in place |
| `/map/tokyo/`  | Every place on our Tokyo list, with a map and filters. One page per city       |

Lodging and flights can be recorded in the repo, and your agent can read them
back to you, but the site doesn't show them yet.

## Adding things by hand

Every item is one short file, and you can create it straight on GitHub with
**Add file → Create new file**.

**A place** goes in `src/content/stops/`, for example
`src/content/stops/some-ramen-place.md`:

```markdown
---
title: Some Ramen Place
city: Tokyo
category: food
link: https://example.com/
lat: 35.0000
lng: 139.0000
---

Why it's worth going, in a sentence or two.
```

`title`, `city` and `category` are required. For the coordinates, right-click
the spot in Google Maps and click the numbers to copy them. If it's a real
booking, add `date: 2027-03-08` and `time: "19:00"` (keep the quotes).

**A day trip** goes in `src/content/daytrips/`:

```markdown
---
name: Kamakura
parent: Tokyo
---

What we'd do there.
```

Every field, the list of categories, and the format for stays, lodging and
flights are in [`AGENTS.md`](AGENTS.md).

## Editing the timeline

On `/overview/`, drag a bar to reorder stays, drag the line between two bars to
move a day across, press **+** to add a stop or day trip, and double-click to
rename.

**Your edits stay in your own browser until you export them.**

1. If a banner says the committed plan has changed, press **RESET** first.
   Otherwise you're editing an old version.
2. Make your changes and press **EXPORT**. A text file downloads.
3. Give it to your agent: *"Apply this exported plan on a new branch, check the
   diff only contains my changes, and open a PR."* Or run it yourself:

```bash
pnpm plan:apply ~/Downloads/islanddao-japan-2027-content.txt
```

## Running it locally

```bash
corepack enable
```

```bash
pnpm install
```

```bash
pnpm dev
```

Then open http://localhost:4321. Before opening a pull request:

```bash
pnpm check
```

It builds the site and catches typos, such as a place in a city that isn't on
the plan. The same check runs on every pull request.

## One-time setup (whoever owns the repo)

1. Push the repo to GitHub and invite everyone under **Settings →
   Collaborators**.
2. Turn on hosting: **Settings → Pages → Source → GitHub Actions**, then re-run
   the deploy workflow. The Pages URL and any custom domain are picked up
   automatically. Pages on a *private* repo needs a paid GitHub plan, and the
   published site is normally public even then.
3. Protect the plan: **Settings → Rules → Rulesets**, require a pull request
   and the `check` status on `main`.
4. Optional: for real Google maps, add `PUBLIC_GOOGLE_MAPS_API_KEY` (secret) and
   `PUBLIC_GOOGLE_MAPS_ID` (variable) to the `github-pages` environment.
   [`.env.example`](.env.example) explains how to restrict the key. Without them
   the site draws a simple pin chart instead.

## Credits

Built from [BlakeHenry/Japan2026](https://github.com/BlakeHenry/Japan2026),
under the [MIT License](LICENSE). How the code works is in
[`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md).

Photo: [Tokyo Shibuya Scramble Crossing 2018-10-09](https://commons.wikimedia.org/wiki/File:Tokyo_Shibuya_Scramble_Crossing_2018-10-09.jpg),
Wikimedia Commons, CC BY-SA 2.0.
