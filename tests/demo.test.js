import { test } from 'node:test';
import assert from 'node:assert/strict';

import { DEMO_KEY, addDays, demoEvent, demoMatches, releaseDemoPractice,
  syncDemo, withoutDemo } from '../public/js/demo.js';
import { nextMatch, teamMatches } from '../public/js/matches.js';
import { seedData } from '../public/js/seed.js';
import { batteryStats, emptyData, eventRounds, tidyData } from '../public/js/store.js';

const TODAY = '2027-03-31';

test('addDays crosses the end of a month', () => {
  assert.equal(addDays('2027-03-31', 1), '2027-04-01');
  assert.equal(addDays('2027-03-01', -1), '2027-02-28');
});

test('the demo event starts today and runs two days', () => {
  assert.deepEqual(demoEvent(TODAY), {
    key: DEMO_KEY,
    name: 'Demo: morning of day 1',
    start_date: TODAY,
    end_date: '2027-04-01',
  });
});

test('the demo schedule is twelve unplayed qualification matches with the team in each', () => {
  const list = teamMatches(demoMatches('5687', TODAY), '5687');
  assert.equal(list.length, 12);
  assert.ok(list.every((m) => m.level === 'qm' && !m.played));
  assert.ok(list.every((m) => m.partners.length === 2 && m.opponents.length === 3));
  assert.ok(list.every((m) => new Set([...m.partners, ...m.opponents, '5687']).size === 6));
  assert.equal(nextMatch(list).label, 'Q4');
  const first = new Date(list[0].time * 1000);
  assert.deepEqual([first.getDate(), first.getHours(), first.getMinutes()], [31, 9, 24]);
  assert.equal(new Date(list.at(-1).time * 1000).getDate(), 1);
});

test('syncDemo adds a morning test round and a practice match once', () => {
  const data = seedData();
  assert.equal(syncDemo(data, TODAY), true);
  const [round] = eventRounds(data, DEMO_KEY);
  assert.equal(round.time, '07:40');
  assert.equal(round.readings.length, 6);
  const uses = data.uses.filter((u) => u.eventKey === DEMO_KEY);
  assert.deepEqual(uses.map((u) => [u.label, u.date, u.matchId.startsWith('x-')]), [['P1', TODAY, true]]);
  assert.equal(syncDemo(data, TODAY), false);
  assert.equal(data.uses.filter((u) => u.eventKey === DEMO_KEY).length, 1);
  // The records survive being saved and loaded.
  assert.deepEqual(tidyData(JSON.parse(JSON.stringify(data))), data);
});

test('syncDemo moves the demo records to a new day and leaves real records alone', () => {
  const data = seedData();
  syncDemo(data, TODAY);
  const real = JSON.stringify(withoutDemo(data).uses);
  assert.equal(syncDemo(data, '2027-04-02'), true);
  assert.equal(eventRounds(data, DEMO_KEY)[0].date, '2027-04-02');
  assert.equal(data.events[DEMO_KEY].start_date, '2027-04-02');
  assert.equal(JSON.stringify(withoutDemo(data).uses), real);
});

test('syncDemo does not bring back demo records that were deleted', () => {
  const data = seedData();
  syncDemo(data, TODAY);
  data.uses = data.uses.filter((u) => u.eventKey !== DEMO_KEY);
  syncDemo(data, '2027-04-02');
  assert.equal(data.uses.filter((u) => u.eventKey === DEMO_KEY).length, 0);
});

test('syncDemo copes with an empty roster', () => {
  const data = emptyData();
  assert.equal(syncDemo(data, TODAY), true);
  assert.deepEqual([data.uses.length, data.rounds.length], [0, 0]);
});

test('withoutDemo keeps demo records out of the all-events numbers', () => {
  const data = seedData();
  const before = batteryStats(data, 'seed-sb', null);
  syncDemo(data, TODAY);
  assert.notDeepEqual(batteryStats(data, 'seed-sb', null), before);
  assert.deepEqual(batteryStats(withoutDemo(data), 'seed-sb', null), before);
  assert.equal(DEMO_KEY in withoutDemo(data).events, false);
});

test('practice matches logged while the demo was showing are kept as real records', () => {
  const data = seedData();
  syncDemo(data, '2027-03-01');
  data.uses.push({ ...data.uses.find((u) => u.eventKey === DEMO_KEY), id: 'mine', matchId: 'x-mine', label: 'P7' });
  assert.equal(releaseDemoPractice(data), true);
  assert.equal(data.uses.find((u) => u.matchId === 'x-mine').eventKey, 'none');
  assert.equal(data.uses.find((u) => u.matchId === 'x-demo-practice-1').eventKey, DEMO_KEY);
  assert.equal(withoutDemo(data).uses.some((u) => u.matchId === 'x-mine'), true);
  assert.equal(releaseDemoPractice(data), false);
});
