import { test } from 'node:test';
import assert from 'node:assert/strict';

import { matchSlot, nextMatch, teamMatches } from '../public/js/matches.js';

const match = (key, level, set, number, red, blue, scores = [-1, -1], time = 1000) => ({
  key: `2026nhalt1_${key}`,
  comp_level: level,
  set_number: set,
  match_number: number,
  alliances: {
    red: { team_keys: red.map((n) => `frc${n}`), score: scores[0] },
    blue: { team_keys: blue.map((n) => `frc${n}`), score: scores[1] },
  },
  time,
  actual_time: null,
});

test('matches get the labels the pit crew uses', () => {
  assert.deepEqual(matchSlot({ comp_level: 'qm', set_number: 1, match_number: 13 }), { id: 'qm13', label: 'Q13' });
  assert.deepEqual(matchSlot({ comp_level: 'sf', set_number: 7, match_number: 1 }), { id: 'sf7', label: 'M7' });
  assert.deepEqual(matchSlot({ comp_level: 'f', set_number: 1, match_number: 2 }), { id: 'f2', label: 'F2' });
  assert.deepEqual(matchSlot({ comp_level: 'qf', set_number: 2, match_number: 3 }), { id: 'qf2m3', label: 'QF2-3' });
});

test('only our matches are listed, in playing order', () => {
  const list = teamMatches(
    [
      match('f1m1', 'f', 1, 1, [5687, 1, 2], [3, 4, 5]),
      match('sf11m1', 'sf', 11, 1, [3, 4, 5], [1, 5687, 2]),
      match('qm6', 'qm', 1, 6, [5687, 1, 2], [3, 4, 5], [80, 70]),
      match('qm4', 'qm', 1, 4, [6, 1, 2], [3, 4, 5], [10, 20]),
      match('qm2', 'qm', 1, 2, [3, 4, 5], [1, 2, 5687], [60, 90]),
      match('sf7m1', 'sf', 7, 1, [5687, 1, 2], [3, 4, 5]),
    ],
    '5687',
  );
  assert.deepEqual(list.map((m) => m.label), ['Q2', 'Q6', 'M7', 'M11', 'F1']);
  assert.deepEqual(
    { side: list[0].side, station: list[0].station, partners: list[0].partners, played: list[0].played, ourScore: list[0].ourScore },
    { side: 'blue', station: 3, partners: ['1', '2'], played: true, ourScore: 90 },
  );
  assert.equal(nextMatch(list).label, 'M7');
  assert.equal(nextMatch(list.slice(0, 2)), null);
});
