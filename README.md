# Payday

A web page for an FRC pit crew. It replaces the battery spreadsheet: which
battery went into the robot for which match, the voltage checks made through
the day, and how each battery does from event to event.

It runs entirely in the browser of a phone or laptop. There is no server to
maintain and nothing to install. It is the sister page of
[Friends and foes](https://github.com/jcwillette/Friends-And-Foes) and shares
its look and its way of getting match data.

## What it does

- **Practice match.** The practice matches, added by hand: practice at the
  shop and practice matches at events, in one list that stays the same
  whichever event is picked. Each one is logged the same way as a comp match.
- **Comp match.** Lists team 5687's matches at the event (qualification,
  playoff and finals). For each one the pit picks the battery from a
  two-column list in rank order, and logs its pre-match voltage on the Battery
  Beak, its voltage in the robot, its end-match voltage on the Battery Beak,
  the time it came out, notes on the battery, and notes on the robot (what
  happened that match and what was changed since the one before). The next
  match is shown large at the top.
- **Battery data.** The roster. Add, rename or retire a battery at any time; a
  retired battery keeps its records. Press the star to tag a **best battery**:
  it gets a gold star everywhere. Pick a **rank** to put the batteries in the
  crew's own order, 1 being the first pick: ranked batteries are listed ahead
  of the rest, in rank order, with their rank beside the name. Each battery
  shows its number of matches and average voltages, for this event or for
  **All matches** (every practice and comp match at every event). Press a
  battery's name to read the **notes on that battery** from its match logs
  and test rounds. Below the roster are the **test rounds**: a test round is one pass over the batteries with the Battery Beak,
  shown side by side, one line per battery, so a battery that is fading
  through the day stands out.

Matches are labelled the way the pit writes them: `Q13` for qualification 13,
`M7` for playoff match 7, `F2` for final 2.

## Where the data lives

- **Battery records** are shared between every device that opens the page.
  Log a battery on the pit phone and it shows on the laptop a moment later,
  with nothing to set up or sign in to on either. The shared copy is kept in a
  [Firebase Realtime Database](https://firebase.google.com/docs/database)
  (Google's cloud database, on its no-cost plan).
- Each device also keeps its own full copy in the browser's storage
  ([localStorage](https://developer.mozilla.org/en-US/docs/Web/API/Window/localStorage)),
  so the page keeps working when the venue internet drops. Changes made
  offline are sent when the connection returns. The line under the header
  says whether everything has been shared.
- When two devices change the same record, the later change wins. Other
  records are not affected.
- **Settings > Export backup** saves an extra copy as a file, **Import backup**
  adds a backup's records to the shared records, and **Export spreadsheet**
  saves everything as a `.csv` file for Excel or Google Sheets.
- **Match schedules** come from FIRST's official
  [FRC Events API](https://frc-api-docs.firstinspires.org/). If FIRST cannot be
  reached or rejects the sign-in, the page asks
  [The Blue Alliance](https://www.thebluealliance.com/) (TBA) instead, through
  its [read API](https://www.thebluealliance.com/apidocs/v3). The line under
  the header says which source was used. The last schedule loaded is kept, so
  the page still works if the venue internet drops.

A new device starts with the roster and records from the paper tracker kept at
Girls Behind the Glass (8 November 2026). They are ordinary records and can be
edited or deleted.

## Demo event

The page opens on the demo the first time it is used on a device, and stays on
it until another event is picked. **Event > Demo: morning of day 1** shows a made-up two-day competition as the
pit sees it first thing on day 1: twelve qualification matches posted and none
played, one test round at 07:40, and one practice match (`P1`) logged by hand.
Use it to show the page to someone or to practise logging.

- It always happens today, so it reads the same whenever it is opened.
- The schedule is made on the device. Nothing is fetched, and the other team
  numbers (9001 and up) are invented.
- Anything logged at the demo is saved and shared like any other record, but
  demo records are left out of the "All matches" numbers and the spreadsheet
  export.
- "Automatic" never picks the demo. Pick another event to leave it; the page
  remembers that choice on the device.

## Set up

### 1. Get the sign-in details (once, free)

The same details as Friends and foes work here.

- **FIRST (main source).** Request a username and key at
  <https://frc-events.firstinspires.org/services/API>. FIRST emails them.
- **The Blue Alliance (backup).** Sign in at
  <https://www.thebluealliance.com/account>, add a key under "Read API Keys"
  and copy it.

Both only allow reading public match data. The page works with either one
alone, and it logs batteries with neither: matches are then added by hand.

### 2. Publish the page (once)

1. In this repository on GitHub, open **Settings > Pages**.
2. Under **Source**, choose **GitHub Actions**.
3. Merge a change into `main`, or run the **Deploy** workflow from the
   **Actions** tab.

The page is then served at `https://jcwillette.github.io/Payday/`. (The app
was first called Battery Bro. The database project and the browser storage
names keep that name so that saved records do not change. The repository was
renamed from `BatteryBro` to `Payday`, which moved the page from
`https://jcwillette.github.io/BatteryBro/`; the old address no longer works.)

### 3. Build the sign-in details into the page (once)

1. In this repository on GitHub, open **Settings > Secrets and variables >
   Actions**.
2. Press **New repository secret** and add each of these:

   | Secret | Value |
   |---|---|
   | `FIRST_API_USERNAME` | The FIRST username |
   | `FIRST_API_KEY` | The FIRST key (authorization token) |
   | `TBA_API_KEY` | The Blue Alliance key |

3. Run the **Deploy** workflow from the **Actions** tab.

Every device that opens the page then gets the match schedule without pasting
anything. The details are not stored in this repository, but they are part of
the published page, so anyone who inspects the page can read them. They only
allow reading public match data, and they can be replaced at any time by
changing the secrets and deploying again.

Without the secrets, each device asks for the details in **Settings** instead,
and **Copy set-up link** makes a link that carries them to another device.

## At an event

- Set **Event** to "Automatic" (a new device starts on the demo). The page shows the event 5687 is attending
  today, otherwise the next one. Pick an earlier event to look back at it.
- Before a match, press **Log battery** on the "Up next" card, choose the
  battery and type the two voltages. After the match, open the same match and
  press **Now** beside "Out of bot at".
- For a practice match, or with no internet, press **Add a match by hand**.
- Times are shown as 12-hour (`2:05 PM`), on the device's clock. A time can
  be typed either way: `2:05 PM` or `14:05`. Typed with no AM or PM, 1:00 to
  6:59 is taken as the afternoon. The spreadsheet export keeps 24-hour times,
  so that it sorts correctly.

## Limits

- The shared records need no sign-in, so anyone who has the page can change
  them, the same as anyone who could pick up the pit's paper tracker. The
  database only accepts Payday records and never a change older than
  the one it holds (`database.rules.json`).
- "Later" is judged by each device's own clock. A device whose clock is set
  wrong by hours can win or lose against another device's change to the same
  record when it should not.
- A device that has never opened the page with internet starts from the
  first-run records and catches up the first time it connects.
- The next match is the first one without a posted result, so it can lag the
  field by a few minutes.
- FIRST gives match times as the clock time at the venue. The page converts
  them using the event's time zone for the zones FRC events are commonly held
  in; for any other zone it assumes the device is in the venue's time zone.
- The fallback to TBA assumes both sources use the same event code (for example
  `MEPIN` and `2027mepin`), which holds for nearly all events.

## Development

Requires [Node.js](https://nodejs.org/) 20 or newer. There are no packages to
install.

```bash
npm start
```

```bash
npm test
```

```bash
FIRST_API_USERNAME=... FIRST_API_KEY=... npm run check:first
```

`npm start` serves the page at <http://localhost:8000>. `npm test` runs the
unit tests. `npm run check:first` makes real requests to FIRST to confirm a
username and key work and prints the team's matches; pull requests run it with
the repository secrets.

| Path | Purpose |
|---|---|
| `public/index.html`, `public/css/` | The page and its styling |
| `public/js/store.js` | The battery records: roster, match logs, test rounds, statistics, backup |
| `public/js/sync.js` | Shares the records between devices: what changed, which change is newer |
| `public/js/cloud.js` | Talks to the cloud database over the web |
| `public/js/cloud-config.js` | The cloud database's web address |
| `database.rules.json` | The cloud database's access rules, as published in the Firebase console |
| `public/js/seed.js` | The records a new device starts with |
| `public/js/demo.js` | The demo event: its schedule and starting records |
| `public/js/matches.js` | Picks out the team's matches and labels them |
| `public/js/events.js` | Chooses which event to show |
| `public/js/first.js` | Fetches data from FIRST and converts it to TBA's shape |
| `public/js/tba.js` | Fetches data from The Blue Alliance |
| `public/js/source.js` | Tries FIRST, then falls back to The Blue Alliance |
| `public/js/settings.js` | Saved settings and the set-up link |
| `public/js/app.js` | Draws the screen and the dialogs |
| `scripts/check-first.js` | Live check of a FIRST username and key |
| `tests/` | Unit tests for the logic above |
| `.github/workflows/` | Runs tests on pull requests; publishes `main` |

To use the page for another team, change the team number in **Settings**, or
change `DEFAULT_TEAM` in `public/js/settings.js`.

### The shared records

The database is the project `battery-bro` in the
[Firebase console](https://console.firebase.google.com/project/battery-bro/database),
under the repository owner's Google account. The page uses its
[REST interface](https://firebase.google.com/docs/reference/rest/database),
so no Firebase software is loaded. Records are stored under `/v1`, one entry
per battery, match log, test round and event; the shape is described at the
top of `public/js/sync.js`.

To use a different database (for example for another team): create a Firebase
project, add a Realtime Database, paste `database.rules.json` into its
**Rules** tab and publish, then put its address in
`public/js/cloud-config.js`. With that address left empty, the page keeps the
records on each device only.

### Contributing

1. Create a branch from `main`.
2. Make the change and run `npm test`.
3. Open a pull request. The tests run automatically, and merging to `main`
   publishes the page.
