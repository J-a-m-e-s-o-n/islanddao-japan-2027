# IslandDAO Japan 2027 🇯🇵

A shared trip planner for a few friends going to
[IslandDAO](https://islanddao.org/events/v6-japan-2027) in Tokyo, 1–19 March
2027. Not an official IslandDAO site.

- **Days:** everyone marks when they're in town, and the days you're all there
  stand out.
- **Ideas:** add restaurants, sights and day trips, with pictures. Everyone swipes right for keen
  or left for pass, the site says when you match, and it suggests the
  days when the people who are keen are around. Tabs for restaurants, shrines,
  day trips and so on; sort by area, most wanted or newest.
- **Stays:** where everyone's staying. Whoever still needs a place says so, suggests Airbnbs and votes on
  them, and sees what each would cost per person.
- **Plan:** a shared calendar with who's coming and what's booked, which you can
  subscribe to from Google or Apple Calendar.
- **To-do and Money:** who's doing what, and who owes whom, in yen.
- **Home:** what's next, what's waiting on *you*, and what friends said about each
  idea since you last looked, so nobody has to chase or scroll back through a chat.

The trip itself is stored in a private database. **This repo is public and holds
only the code**, so please don't put names, plans or the site's address in it.

## I'm on the trip

1. Open the site and create an account: your name and a password. If a friend
   already added you, use the same name. Your phone then stays signed in.
2. Go to **Days** and set when you're in town. Everything else builds on that.
3. Vote on **Ideas**, and add your own.

On a phone, use "Add to Home Screen" and it works like an app. Offline it shows
the last copy it loaded, but changes need a connection.

### Use your own Claude (or another agent)

Your agent can read and change the same live plan. In the site, open **Info**, tap
**Copy message for your agent**, and paste it. The agent has to be able to run
commands or call web addresses, like Claude Code. One that can only read pages can
tell you what's planned but can't change it.

The message contains a key that acts as you, so only give it to your own agent.
Changing your password cancels it. Then ask for things like:

- "I'm in Tokyo March 3 to 15, maybe until the 17th."
- "Find three good ramen places near Shibuya. I'll tell you which to add."
- "When could we all do a day trip to Kamakura?"
- "I paid ¥21,450 for dinner with Kai and Mina. Split it."

## Putting it online (once)

1. In [Vercel](https://vercel.com/new), import this repo. It detects Astro; leave
   the build settings alone.
2. In the project, open **Storage** and add **Upstash Redis**. The free plan is
   plenty for a small group. Connect it to the project.
3. Optional: to decide who can make an account, add a group code as
   `TRIP_PASSCODE` in **Settings → Environment Variables**. At least 10 characters in
   plain English letters, numbers or symbols. A few random words work well.
4. **Redeploy**, so the settings take effect. Then open the site, join, and send
   your friends the address.

Until the database is there, the site refuses to open and
tells you what's missing. Leave Vercel's "Automatically expose System Environment
Variables" setting on, which is the default.

**Good to know**

- Preview deployments keep their own separate practice data.
- Without `TRIP_PASSCODE`, anyone who has or guesses the address can make an
  account and see everything. Changing it doesn't affect people who already have
  one.
- Somebody forgot their password? Any friend can give them a new one from **Info →
  People**.
- **Info → Download a backup** saves everything except uploaded pictures and
  passwords as a file. Worth doing before the
  trip.
- Everyone with an account can see and change everything, so keep door codes, passport details and wallet addresses out of it.

## Working on the site

```bash
corepack enable
```

```bash
pnpm install
```

```bash
pnpm dev
```

Then open http://localhost:4321. It keeps a
practice trip on your computer. `pnpm check` runs the type check, build and
tests, and has to pass before a pull request is merged. Some tests need
`redis-server` and are skipped without it. How it fits together is in
[`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md).

## Credits

Started from [BlakeHenry/Japan2026](https://github.com/BlakeHenry/Japan2026),
under the [MIT License](LICENSE).

Photo: [Tokyo Shibuya Scramble Crossing 2018-10-09](https://commons.wikimedia.org/wiki/File:Tokyo_Shibuya_Scramble_Crossing_2018-10-09.jpg),
Wikimedia Commons, CC BY-SA 2.0.
