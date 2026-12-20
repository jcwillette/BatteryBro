// What a brand-new device starts with: the roster and the records from the
// paper tracker kept at Girls Behind the Glass (8 November 2026), the last
// event before this page existed. It is ordinary data once loaded: every part
// of it can be edited or deleted.

import { emptyData } from './store.js';

const EVENT = {
  key: '2026nhalt1',
  name: 'Girls Behind the Glass',
  start_date: '2026-11-08',
  end_date: '2026-11-08',
};

const NAMES = {
  sb: 'Sweetie Bell',
  gj: 'Green Jewel',
  ct: 'Cheese Tax',
  aj: 'Apple Jack',
  ts: 'Twilight Sparkle',
  ra: 'Rarity',
};

// match id, label, start time, battery, beak V, in bot V, out of bot, notes
const USES = [
  ['qm2', 'Q2', '09:08', 'sb', 14, 12.8, '09:17', ''],
  ['qm6', 'Q6', '09:54', 'gj', 13.3, 12.8, '10:04', ''],
  ['qm9', 'Q9', '10:31', 'ct', 13.4, 12.8, '10:41', ''],
  ['qm13', 'Q13', '11:13', 'sb', 13.3, 12.7, '11:20', ''],
  ['qm17', 'Q17', '11:58', 'gj', 13.5, 12.96, '12:20', ''],
  ['sf1', 'M1', '14:08', 'aj', 13.2, 12.8, '14:47', ''],
  ['sf7', 'M7', '15:24', 'ts', 13.3, 12.9, '15:40', ''],
  ['sf11', 'M11', '16:16', 'sb', 13.5, 12.8, '16:36', ''],
  ['f1', 'F1', '17:14', 'gj', 13.4, 12.9, '17:26', 'In bot charge told by Aggie. Ethernet port broken.'],
  ['f2', 'F2', '17:38', 'ct', 13.5, null, '', 'Did not get pre-match charge. Ethernet port broken.'],
];

// time, then [battery, volts, note] for each battery checked
const ROUNDS = [
  ['08:03', [['gj', 13.3], ['sb', 13.8], ['ct', 13.2], ['ra', 13.2, '12.5 in bot at 10:45'], ['ts', 13.3, '12.5 in bot at 10:46']]],
  ['11:18', [['gj', 13.5], ['sb', null, 'Not taken'], ['ct', 13.2], ['ra', 13.1], ['ts', 13.3]]],
  ['13:48', [['gj', 13.4], ['sb', 13.2], ['ct', 13.4], ['ra', 13.1], ['ts', 13.3], ['aj', 13.1]]],
  ['16:20', [['gj', 13.6], ['sb', null, 'In bot'], ['ct', 13.2], ['ra', 13.3], ['ts', 13.3], ['aj', 13.5]]],
];

export function seedData() {
  const data = emptyData();
  const id = (short) => `seed-${short}`;
  data.batteries = Object.entries(NAMES).map(([short, name]) => ({
    id: id(short),
    name,
    best: false,
    rank: null,
    active: true,
    addedAt: EVENT.start_date,
  }));
  data.uses = USES.map(([matchId, label, time, battery, beak, inBot, outAt, notes]) => ({
    id: `seed-${matchId}`,
    eventKey: EVENT.key,
    matchId,
    label,
    date: EVENT.start_date,
    time,
    batteryId: id(battery),
    beak,
    inBot,
    outAt,
    notes,
  }));
  data.rounds = ROUNDS.map(([time, readings]) => ({
    id: `seed-round-${time.replace(':', '')}`,
    eventKey: EVENT.key,
    date: EVENT.start_date,
    time,
    readings: readings.map(([battery, volts, notes = '']) => ({ batteryId: id(battery), volts, notes })),
  }));
  data.events[EVENT.key] = { ...EVENT };
  return data;
}
