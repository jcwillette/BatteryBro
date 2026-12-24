import { test } from 'node:test';
import assert from 'node:assert/strict';

import { seedData } from '../public/js/seed.js';
import {
  activeRoster,
  addBattery,
  batteryByEvent,
  batteryNotes,
  batteryStats,
  deleteBattery,
  emptyData,
  eventRounds,
  exportJson,
  findUse,
  formatClock,
  formatVolts,
  historyCount,
  importJson,
  isPractice,
  loadData,
  nameProblem,
  parseClock,
  parseVolts,
  rankedBatteries,
  saveData,
  saveRound,
  saveUse,
  setRank,
  tidyData,
  toCsv,
} from '../public/js/store.js';

function fakeStorage() {
  const items = new Map();
  return {
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => items.set(key, String(value)),
  };
}

test('voltages are read from what was typed', () => {
  assert.equal(parseVolts('13.2'), 13.2);
  assert.equal(parseVolts(' 12,96 V'), 12.96);
  assert.equal(parseVolts(''), null);
  assert.ok(Number.isNaN(parseVolts('n/a')));
  assert.ok(Number.isNaN(parseVolts('132')));
  assert.ok(Number.isNaN(parseVolts('25')));
});

test('typed times are read as 12-hour or 24-hour and saved as 24-hour', () => {
  assert.equal(parseClock('9:17'), '09:17');
  assert.equal(parseClock('1405'), '14:05');
  assert.equal(parseClock('14:05'), '14:05');
  assert.equal(parseClock('2:05 PM'), '14:05');
  assert.equal(parseClock('2:05pm'), '14:05');
  assert.equal(parseClock('205p'), '14:05');
  assert.equal(parseClock('2pm'), '14:00');
  assert.equal(parseClock('12:30 AM'), '00:30');
  assert.equal(parseClock('12:30 pm'), '12:30');
  assert.equal(parseClock('11:59 a.m.'), '11:59');
  assert.equal(parseClock(''), null);
  assert.ok(Number.isNaN(parseClock('25:00')));
  assert.ok(Number.isNaN(parseClock('13:00 pm')));
  assert.ok(Number.isNaN(parseClock('9')));
  assert.ok(Number.isNaN(parseClock('9:75')));
});

test('with no AM or PM, 1 to 6 means the afternoon unless a leading zero is typed', () => {
  assert.equal(parseClock('2:05'), '14:05');
  assert.equal(parseClock('6:59'), '18:59');
  assert.equal(parseClock('7:00'), '07:00');
  assert.equal(parseClock('02:05'), '02:05');
  assert.equal(parseClock('2:05 am'), '02:05');
});

test('saved times are shown as 12-hour', () => {
  assert.equal(formatClock('14:05'), '2:05 PM');
  assert.equal(formatClock('09:17'), '9:17 AM');
  assert.equal(formatClock('00:30'), '12:30 AM');
  assert.equal(formatClock('12:00'), '12:00 PM');
  assert.equal(formatClock(''), '');
  assert.equal(parseClock(formatClock('18:45')), '18:45');
});

test('voltages are shown with one or two decimals', () => {
  assert.equal(formatVolts(14), '14.0');
  assert.equal(formatVolts(13.3), '13.3');
  assert.equal(formatVolts(12.96), '12.96');
  assert.equal(formatVolts(null), '');
});

test('the roster can grow, and names must be new', () => {
  const data = emptyData();
  const { battery } = addBattery(data, '  Rainbow Dash ');
  assert.equal(battery.name, 'Rainbow Dash');
  assert.match(addBattery(data, 'rainbow dash').problem, /already/);
  assert.match(nameProblem(data, ''), /name/);
  assert.equal(nameProblem(data, 'Rainbow Dash', battery.id), '');
  battery.active = false;
  assert.match(nameProblem(data, 'Rainbow Dash'), /off the roster/);
  assert.equal(activeRoster(data).length, 0);
});

test('best batteries are listed first', () => {
  const data = seedData();
  data.batteries.find((b) => b.name === 'Rarity').best = true;
  assert.deepEqual(activeRoster(data).slice(0, 2).map((b) => b.name), ['Rarity', 'Apple Jack']);
});

test('ranked batteries are listed first, in rank order', () => {
  const data = seedData();
  const id = (name) => data.batteries.find((b) => b.name === name).id;
  data.batteries.find((b) => b.name === 'Apple Jack').best = true;
  setRank(data, id('Rarity'), 1);
  setRank(data, id('Cheese Tax'), 2);
  assert.deepEqual(activeRoster(data).slice(0, 3).map((b) => b.name), ['Rarity', 'Cheese Tax', 'Apple Jack']);
});

test('ranking a battery moves the others to make room', () => {
  const data = seedData();
  const id = (name) => data.batteries.find((b) => b.name === name).id;
  const order = () => rankedBatteries(data).map((b) => `${b.rank} ${b.name}`);
  setRank(data, id('Rarity'), 1);
  setRank(data, id('Cheese Tax'), 1);
  setRank(data, id('Green Jewel'), 9);
  assert.deepEqual(order(), ['1 Cheese Tax', '2 Rarity', '3 Green Jewel']);
  setRank(data, id('Green Jewel'), 1);
  assert.deepEqual(order(), ['1 Green Jewel', '2 Cheese Tax', '3 Rarity']);
  setRank(data, id('Cheese Tax'), null);
  assert.deepEqual(order(), ['1 Green Jewel', '2 Rarity']);
  deleteBattery(data, id('Green Jewel'));
  assert.deepEqual(order(), ['1 Rarity']);
});

test('ranks survive a save, and a retired battery loses its rank', () => {
  const data = seedData();
  const [first, second, third] = data.batteries;
  setRank(data, first.id, 1);
  setRank(data, second.id, 2);
  setRank(data, third.id, 3);
  assert.deepEqual(importJson(exportJson(data)).data, data);
  first.active = false;
  const tidy = tidyData(JSON.parse(JSON.stringify(data)));
  assert.deepEqual(tidy.batteries.slice(0, 3).map((b) => b.rank), [null, 1, 2]);
  assert.equal(tidyData({ batteries: [{ id: 'a', name: 'Old' }] }).batteries[0].rank, null);
});

test('logging a match again replaces the earlier log', () => {
  const data = seedData();
  const before = data.uses.length;
  saveUse(data, { eventKey: '2026nhalt1', matchId: 'qm2', label: 'Q2', batteryId: 'seed-ra', beak: 13.1 });
  assert.equal(data.uses.length, before);
  const use = findUse(data, '2026nhalt1', 'qm2');
  assert.equal(use.batteryId, 'seed-ra');
  assert.equal(use.date, '2026-11-08'); // kept from the earlier log
  // Saving an empty log removes it.
  saveUse(data, { eventKey: '2026nhalt1', matchId: 'qm2', label: 'Q2' });
  assert.equal(findUse(data, '2026nhalt1', 'qm2'), null);
});

test('a test round keeps only the batteries that were checked', () => {
  const data = seedData();
  const round = saveRound(data, {
    eventKey: '2027mepin',
    date: '2027-03-05',
    time: '09:30',
    readings: [
      { batteryId: 'seed-gj', volts: 13.4, notes: '' },
      { batteryId: 'seed-sb', volts: null, notes: '' },
      { batteryId: 'seed-ct', volts: null, notes: 'in bot' },
    ],
  });
  assert.equal(round.readings.length, 2);
  assert.deepEqual(eventRounds(data, '2027mepin').map((r) => r.time), ['09:30']);
  assert.equal(eventRounds(data, '2026nhalt1').length, 4);
});

test('statistics cover one event or all of them', () => {
  const data = seedData();
  const here = batteryStats(data, 'seed-gj', '2026nhalt1');
  assert.equal(here.matches, 3);
  assert.equal(formatVolts(here.avgBeak), '13.4'); // 13.3, 13.5, 13.4
  assert.equal(formatVolts(here.avgInBot), '12.89'); // 12.8, 12.96, 12.9
  assert.equal(here.tests, 4);
  assert.deepEqual(here.last, { volts: 13.4, date: '2026-11-08', time: '17:14' });

  saveUse(data, { eventKey: '2027mepin', matchId: 'qm1', label: 'Q1', date: '2027-03-05', time: '10:00', batteryId: 'seed-gj', beak: 13.0 });
  assert.equal(batteryStats(data, 'seed-gj', '2027mepin').matches, 1);
  assert.equal(batteryStats(data, 'seed-gj', null).matches, 4);
  assert.equal(batteryStats(data, 'seed-gj', null).last.volts, 13.0);
  // Newest event first; an event the page was never told about is listed by its key.
  assert.deepEqual(batteryByEvent(data, 'seed-gj').map((x) => x.event.key).sort(), ['2026nhalt1', '2027mepin']);
});

test('deleting a battery removes its records', () => {
  const data = seedData();
  assert.equal(historyCount(data, 'seed-ra'), 4);
  deleteBattery(data, 'seed-ra');
  assert.equal(historyCount(data, 'seed-ra'), 0);
  assert.equal(data.batteries.length, 5);
  assert.equal(data.rounds.length, 4);
});

test('records survive being saved and loaded again', () => {
  const storage = fakeStorage();
  assert.equal(loadData(storage), null);
  const data = seedData();
  data.batteries[0].best = true;
  assert.equal(saveData(data, storage), true);
  assert.deepEqual(loadData(storage), data);
});

test('a backup can be exported and imported', () => {
  const data = seedData();
  assert.deepEqual(importJson(exportJson(data)).data, data);
  assert.match(importJson('not json').problem, /not a Payday backup/);
  assert.match(importJson('{"batteries": []}').problem, /not a Payday backup/);
});

test('a backup made when the app was called Battery Bro is still read', () => {
  const data = seedData();
  const old = JSON.stringify({ app: 'battery-bro', ...data });
  assert.deepEqual(importJson(old).data, data);
});

test('a match log made before the new fields loads unchanged', () => {
  const data = seedData();
  assert.deepEqual(tidyData(JSON.parse(JSON.stringify(data))), data);
  assert.equal('endBeak' in data.uses[0], false);
  assert.equal('robotNotes' in data.uses[0], false);
});

test('a match log keeps the end-match voltage and the notes on the robot', () => {
  const data = seedData();
  const use = saveUse(data, {
    eventKey: 'e', matchId: 'x-1', label: 'P1', batteryId: 'seed-sb',
    beak: 13.4, inBot: 12.9, endBeak: 12.3, notes: ' warm ', robotNotes: ' swapped the intake belt ',
  });
  assert.equal(use.endBeak, 12.3);
  assert.equal(use.notes, 'warm');
  assert.equal(use.robotNotes, 'swapped the intake belt');
  assert.deepEqual(tidyData(JSON.parse(JSON.stringify(data))), data);
  assert.equal(isPractice(use), true);
  assert.equal(isPractice(data.uses[0]), false);
  assert.equal(batteryStats(data, 'seed-sb', 'e').avgEndBeak, 12.3);
  // Only notes on the robot is enough to keep a log.
  assert.ok(saveUse(data, { eventKey: 'e', matchId: 'qm1', label: 'Q1', robotNotes: 'tipped over' }));
  // A battery's notes: from its match logs and its test readings, newest first, without the robot's.
  saveUse(data, { eventKey: 'e', matchId: 'x-2', label: 'P2', date: '2027-01-02', time: '10:00', batteryId: 'seed-sb', notes: 'ran hot', robotNotes: 'new wheels' });
  assert.deepEqual(batteryNotes(data, 'seed-sb').map((n) => [n.label, n.notes]).slice(0, 1), [['P2', 'ran hot']]);
  assert.equal(batteryNotes(data, 'seed-sb').some((n) => n.notes === 'new wheels'), false);
  assert.deepEqual(batteryNotes(data, 'seed-ra').map((n) => n.label), ['Test']);
});

test('the spreadsheet has one line per record', () => {
  const lines = toCsv(seedData()).trim().split('\r\n');
  assert.equal(lines.length, 1 + 10 + 22);
  assert.equal(lines[0], 'Event,Date,Time,Kind,Match,Battery,Pre-match beak V,In bot V,End-match beak V,Out of bot,Notes on battery,Notes on robot');
  assert.equal(lines[1], 'Girls Behind the Glass,2026-11-08,08:03,Test,,Green Jewel,13.3,,,,,');
  assert.ok(lines.includes('Girls Behind the Glass,2026-11-08,09:08,Comp match,Q2,Sweetie Bell,14.0,12.8,,09:17,,'));
});
