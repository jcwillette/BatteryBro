import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  authHeader,
  playoffSlot,
  splitEventKey,
  toTbaEvents,
  toTbaMatches,
  venueTimeToUnix,
} from '../public/js/first.js';
import { nextMatch, teamMatches } from '../public/js/matches.js';
import { askWithBackup } from '../public/js/source.js';

const stations = (numbers) =>
  numbers.map((teamNumber, i) => ({
    teamNumber,
    station: `${i < 3 ? 'Red' : 'Blue'}${(i % 3) + 1}`,
    surrogate: false,
  }));

const schedule = {
  Schedule: [
    { matchNumber: 1, startTime: '2026-03-06T09:00:00', teams: stations([1, 2, 3, 4, 5, 6]) },
    // Stations out of order on purpose.
    { matchNumber: 2, startTime: '2026-03-06T09:08:00', teams: stations([7, 8, 9, 10, 11, 12]).reverse() },
  ],
};
const results = {
  Matches: [
    {
      matchNumber: 1,
      actualStartTime: '2026-03-06T09:01:35.9',
      scoreRedFinal: 85,
      scoreBlueFinal: 72,
      teams: stations([1, 2, 3, 4, 5, 6]),
    },
  ],
};

test('sign-in header is HTTP Basic with username:key', () => {
  assert.equal(authHeader({ username: 'user', key: 'pass' }), 'Basic dXNlcjpwYXNz');
});

test('event keys split into season and FIRST event code', () => {
  assert.deepEqual(splitEventKey('2027mepin'), { season: '2027', code: 'MEPIN' });
  assert.throws(() => splitEventKey('demo'));
});

test('venue clock time is read in the event time zone', () => {
  // 09:00 Eastern Standard Time (UTC-5) is 14:00 UTC.
  assert.equal(venueTimeToUnix('2026-03-06T09:00:00', 'Eastern Standard Time'), Date.UTC(2026, 2, 6, 14) / 1000);
  // Daylight saving: 09:00 Eastern on 20 March is 13:00 UTC.
  assert.equal(venueTimeToUnix('2026-03-20T09:00:00', 'Eastern Standard Time'), Date.UTC(2026, 2, 20, 13) / 1000);
  // Arizona never changes its clocks.
  assert.equal(venueTimeToUnix('2026-03-20T09:00:00', 'US Mountain Standard Time'), Date.UTC(2026, 2, 20, 16) / 1000);
  assert.equal(venueTimeToUnix(null, 'Eastern Standard Time'), null);
});

test('an unknown time zone falls back to the device clock', () => {
  const expected = Math.floor(new Date(2026, 2, 6, 9, 0, 0).getTime() / 1000);
  assert.equal(venueTimeToUnix('2026-03-06T09:00:00', 'Somewhere Standard Time'), expected);
  assert.equal(venueTimeToUnix('2026-03-06T09:00:00', undefined), expected);
});

test('events are converted to the TBA shape', () => {
  const events = toTbaEvents(
    {
      Events: [
        {
          code: 'MEPIN',
          name: 'NE District Pine Tree Event',
          timezone: 'Eastern Standard Time',
          dateStart: '2026-03-26T00:00:00',
          dateEnd: '2026-03-28T23:59:59',
        },
      ],
    },
    2026,
  );
  assert.deepEqual(events, [
    {
      key: '2026mepin',
      name: 'NE District Pine Tree Event',
      start_date: '2026-03-26',
      end_date: '2026-03-28',
      timezone: 'Eastern Standard Time',
    },
  ]);
  assert.deepEqual(toTbaEvents({}, 2026), []);
});

test('schedule and results merge into matches the page understands', () => {
  const matches = toTbaMatches(schedule, results, '2026mepin', 'Eastern Standard Time');
  assert.equal(matches[0].key, '2026mepin_qm1');
  assert.equal(matches[0].winning_alliance, 'red');
  // Driver-station order is restored even when FIRST lists teams out of order.
  assert.deepEqual(matches[1].alliances.red.team_keys, ['frc7', 'frc8', 'frc9']);
  assert.equal(matches[1].time, Date.UTC(2026, 2, 6, 14, 8) / 1000);

  const ours = teamMatches(matches, '8');
  assert.deepEqual(ours.map((m) => [m.label, m.side, m.station, m.played]), [['Q2', 'red', 2, false]]);
  const theirs = teamMatches(matches, '5');
  assert.deepEqual(
    { label: theirs[0].label, played: theirs[0].played, ourScore: theirs[0].ourScore, theirScore: theirs[0].theirScore },
    { label: 'Q1', played: true, ourScore: 72, theirScore: 85 },
  );
  assert.equal(nextMatch(theirs), null);
});

test('playoff matches are filed the way The Blue Alliance files them', () => {
  assert.deepEqual(playoffSlot({ matchNumber: 7, description: 'Match 7 (R2)' }), { comp_level: 'sf', set_number: 7, match_number: 1 });
  assert.deepEqual(playoffSlot({ matchNumber: 15, description: 'Final 2' }), { comp_level: 'f', set_number: 1, match_number: 2 });
  // Without a description, go by the number: 13 bracket matches, then the finals.
  assert.deepEqual(playoffSlot({ matchNumber: 11 }), { comp_level: 'sf', set_number: 11, match_number: 1 });
  assert.deepEqual(playoffSlot({ matchNumber: 14 }), { comp_level: 'f', set_number: 1, match_number: 1 });

  const playoffs = {
    Schedule: [
      { matchNumber: 7, description: 'Match 7 (R2)', startTime: '2026-03-08T14:00:00', teams: stations([1, 2, 3, 4, 5, 6]) },
      { matchNumber: 14, description: 'Final 1', startTime: '2026-03-08T16:00:00', teams: stations([1, 2, 3, 4, 5, 6]) },
    ],
  };
  const matches = toTbaMatches(playoffs, null, '2026mepin', 'Eastern Standard Time', 'playoff');
  assert.deepEqual(matches.map((m) => m.key), ['2026mepin_sf7m1', '2026mepin_f1m1']);
  assert.deepEqual(teamMatches(matches, '1').map((m) => m.label), ['M7', 'F1']);
  // No playoff schedule yet is simply no matches.
  assert.deepEqual(toTbaMatches(null, null, '2026mepin', 'Eastern Standard Time', 'playoff'), []);
});

test('FIRST is asked first and TBA is not touched when it answers', async () => {
  let tbaAsked = false;
  const answer = await askWithBackup({
    first: { username: 'u', key: 'k' },
    tbaKey: 'tba',
    askFirst: async () => 'from first',
    askTba: async () => {
      tbaAsked = true;
      return 'from tba';
    },
  });
  assert.deepEqual(answer, { value: 'from first', source: 'first', firstError: null });
  assert.equal(tbaAsked, false);
});

test('TBA answers when FIRST fails, and the reason is kept', async () => {
  const answer = await askWithBackup({
    first: { username: 'u', key: 'k' },
    tbaKey: 'tba',
    askFirst: async () => {
      throw new Error('FIRST is down.');
    },
    askTba: async (key) => `from tba with ${key}`,
  });
  assert.deepEqual(answer, { value: 'from tba with tba', source: 'tba', firstError: 'FIRST is down.' });
});

test('with no TBA key, a FIRST failure is reported as it is', async () => {
  await assert.rejects(
    askWithBackup({
      first: { username: 'u', key: 'k' },
      tbaKey: '',
      askFirst: async () => {
        throw new Error('FIRST is down.');
      },
      askTba: async () => 'never',
    }),
    /FIRST is down/,
  );
});

test('with no FIRST sign-in, TBA is the only source', async () => {
  const answer = await askWithBackup({
    first: null,
    tbaKey: 'tba',
    askFirst: async () => 'never',
    askTba: async () => 'from tba',
  });
  assert.deepEqual(answer, { value: 'from tba', source: 'tba', firstError: null });
});
