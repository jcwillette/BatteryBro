// A made-up event for showing the page to someone, or for practising on it:
// the morning of the first day of a two-day competition. The qualification
// schedule is posted and nothing has been played, the batteries have had their
// first check of the day, and one practice match has been logged by hand.
//
// It always happens "today": the dates move with the calendar, so it reads the
// same whenever it is opened. Nothing here comes from FIRST or The Blue
// Alliance, and the team numbers in the schedule are invented.

import { activeRoster } from './store.js';

export const DEMO_KEY = 'demo';
const DEMO_NAME = 'Demo: morning of day 1';

export const isDemo = (event) => event?.key === DEMO_KEY;

const pad = (n) => String(n).padStart(2, '0');

function toDate(day) {
  const [year, month, date] = day.split('-').map(Number);
  return new Date(year, month - 1, date);
}

/** "2027-03-31" + 1 -> "2027-04-01". */
export function addDays(day, count) {
  const date = toDate(day);
  date.setDate(date.getDate() + count);
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export const daysBetween = (from, to) => Math.round((toDate(to) - toDate(from)) / 86_400_000);

/** The demo event, with today as its first day. */
export function demoEvent(today) {
  return { key: DEMO_KEY, name: DEMO_NAME, start_date: today, end_date: addDays(today, 1) };
}

// Twelve qualification matches, eight on day 1 and four on day 2:
// day (0 or 1), start time, match number, our alliance, our station.
const SCHEDULE = [
  [0, '09:24', 4, 'red', 2],
  [0, '10:12', 11, 'blue', 1],
  [0, '11:06', 19, 'blue', 3],
  [0, '11:48', 25, 'red', 1],
  [0, '13:30', 33, 'red', 3],
  [0, '14:18', 40, 'blue', 2],
  [0, '15:12', 48, 'red', 2],
  [0, '16:00', 55, 'blue', 1],
  [1, '09:10', 62, 'blue', 2],
  [1, '09:52', 68, 'red', 3],
  [1, '10:40', 75, 'red', 1],
  [1, '11:22', 80, 'blue', 3],
];

// Invented team numbers for the other five robots in each match.
const FIRST_OTHER_TEAM = 9001;
const OTHER_TEAMS = 34;

/**
 * The demo schedule for one team, in The Blue Alliance's shape, with nothing
 * played yet. Times are on this device's clock.
 */
export function demoMatches(team, today) {
  const us = `frc${team}`;
  return SCHEDULE.map(([day, time, number, side, station], index) => {
    const others = Array.from(
      { length: 5 },
      (_, i) => `frc${FIRST_OTHER_TEAM + ((index * 5 + i * 7) % OTHER_TEAMS)}`,
    );
    const ours = others.slice(0, 2);
    ours.splice(station - 1, 0, us);
    const theirs = others.slice(2);
    const [hour, minute] = time.split(':').map(Number);
    const start = toDate(addDays(today, day));
    start.setHours(hour, minute, 0, 0);
    return {
      comp_level: 'qm',
      set_number: 1,
      match_number: number,
      time: Math.floor(start.getTime() / 1000),
      alliances: {
        red: { team_keys: side === 'red' ? ours : theirs, score: -1 },
        blue: { team_keys: side === 'blue' ? ours : theirs, score: -1 },
      },
    };
  });
}

// Voltages for the first check of the day, straight off the chargers.
const MORNING_VOLTS = [13.4, 13.6, 13.3, 13.5, 13.2, 13.4, 13.3, 13.5];

/** The records the demo starts with, using the batteries on the roster. */
function addDemoRecords(data, today) {
  const roster = activeRoster(data);
  if (!roster.length) return;
  data.rounds.push({
    id: 'demo-round-0740',
    eventKey: DEMO_KEY,
    date: today,
    time: '07:40',
    readings: roster.map((battery, index) => ({
      batteryId: battery.id,
      volts: MORNING_VOLTS[index % MORNING_VOLTS.length],
      notes: '',
    })),
  });
  data.uses.push({
    id: 'demo-practice-1',
    eventKey: DEMO_KEY,
    matchId: DEMO_PRACTICE_ID,
    label: 'P1',
    date: today,
    time: '08:15',
    batteryId: roster[0].id,
    beak: MORNING_VOLTS[0],
    inBot: 12.9,
    endBeak: 12.4,
    outAt: '08:27',
    notes: '',
    robotNotes: 'Practice match. Intake jammed once.',
  });
}

/**
 * Keep the demo event in the saved data and on today's date. The first time,
 * its starting records are added; after that they are only moved to today,
 * together with anything logged at the demo since. Returns true when the data
 * changed and needs saving.
 */
export function syncDemo(data, today) {
  const saved = data.events[DEMO_KEY];
  if (saved?.start_date === today) return false;
  if (!saved) {
    addDemoRecords(data, today);
  } else if (saved.start_date) {
    const shift = daysBetween(saved.start_date, today);
    for (const record of [...data.uses, ...data.rounds]) {
      if (record.eventKey === DEMO_KEY && record.date) record.date = addDays(record.date, shift);
    }
  }
  data.events[DEMO_KEY] = demoEvent(today);
  return true;
}

const DEMO_PRACTICE_ID = 'x-demo-practice-1';

/**
 * Practice matches no longer belong to the event that was on screen. Ones the
 * crew logged while the demo was showing are real records, so they are moved
 * out of the demo and filed under no event, where they show whichever event
 * is picked. The demo's own example practice match stays. Returns true when
 * anything moved.
 */
export function releaseDemoPractice(data) {
  let moved = false;
  for (const use of data.uses) {
    if (use.eventKey !== DEMO_KEY || !use.matchId.startsWith('x-') || use.matchId === DEMO_PRACTICE_ID) continue;
    use.eventKey = 'none';
    moved = true;
  }
  return moved;
}

/** The data with the demo's records left out, so they never count in real numbers. */
export function withoutDemo(data) {
  const events = { ...data.events };
  delete events[DEMO_KEY];
  return {
    ...data,
    uses: data.uses.filter((u) => u.eventKey !== DEMO_KEY),
    rounds: data.rounds.filter((r) => r.eventKey !== DEMO_KEY),
    events,
  };
}
