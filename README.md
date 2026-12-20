# Battery Bro

A web page for an FRC pit crew. It replaces the battery spreadsheet: which
battery went into the robot for which match, the voltage checks made through
the day, and how each battery does from event to event.

It runs entirely in the browser of a phone or laptop. There is no server to
maintain and nothing to install. It is the sister page of
[Friends and foes](https://github.com/jcwillette/Friends-And-Foes) and shares
its look and its way of getting match data.

## What it does

- **Matches.** Lists team 5687's matches at the event (qualification, playoff
  and finals). For each one the pit logs the battery, its voltage on the
  Battery Beak, its voltage in the robot, the time it came out, and notes. The
  next match is shown large at the top.
- **Tests.** A test round is one pass over the batteries with the Battery Beak.
  The page shows the rounds side by side, one line per battery, so a battery
  that is fading through the day stands out.
- **Batteries.** The roster. Add, rename or retire a battery at any time; a
  retired battery keeps its records. Press the star to tag a **best battery**:
  it gets a gold star everywhere and is listed first when choosing a battery
  for a match. Pick a **rank** to put the batteries in the crew's own order,
  1 being the first pick: ranked batteries are listed ahead of the rest, in
  rank order, with their rank beside the name. Each battery shows its number of matches and average voltages,
  for this event or for all events.

Matches are labelled the way the pit writes them: `Q13` for qualification 13,
`M7` for playoff match 7, `F2` for final 2.

## Where the data lives

- **Battery records** are saved in the browser's own storage
  ([localStorage](https://developer.mozilla.org/en-US/docs/Web/API/Window/localStorage))
  on the device that entered them. They are still there after the page or the
  device is closed. They are **not** shared between devices: use one pit device
  for logging, and **Settings > Export backup** after each event. **Import
  backup** loads that file on another device. **Export spreadsheet** saves
  everything as a `.csv` file for Excel or Google Sheets.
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
- Anything logged at the demo is saved like any other record, but demo records
  are left out of the "All events" numbers and the spreadsheet export.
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

The page is then served at `https://jcwillette.github.io/BatteryBro/`.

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
- Times are 24-hour, on the device's clock.

## Limits

- Records stay on the device that entered them (see above). Clearing the
  browser's site data deletes them, so export a backup after each event.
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

### Contributing

1. Create a branch from `main`.
2. Make the change and run `npm test`.
3. Open a pull request. The tests run automatically, and merging to `main`
   publishes the page.
