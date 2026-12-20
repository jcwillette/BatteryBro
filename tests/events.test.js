import { test } from 'node:test';
import assert from 'node:assert/strict';

import { localDate, pickEvent, sortEvents } from '../public/js/events.js';

const event = (key, start, end = start) => ({ key, start_date: start, end_date: end });

const SEASON = [
  event('2027mepin', '2027-04-02', '2027-04-04'),
  event('2027marea', '2027-03-12', '2027-03-14'),
  event('2026nhalt', '2026-11-07'),
];

test('localDate formats a date the way TBA does', () => {
  assert.equal(localDate(new Date(2027, 2, 5)), '2027-03-05');
});

test('sortEvents orders oldest first without changing the input', () => {
  const input = [...SEASON];
  assert.deepEqual(sortEvents(input).map((e) => e.key), ['2026nhalt', '2027marea', '2027mepin']);
  assert.deepEqual(input, SEASON);
});

test('pickEvent prefers an event running today', () => {
  assert.equal(pickEvent(SEASON, '2027-03-12').key, '2027marea');
  assert.equal(pickEvent(SEASON, '2027-03-14').key, '2027marea');
});

test('pickEvent takes the earlier-starting event when two overlap', () => {
  const overlapping = [event('2026necmp', '2026-04-18'), event('2026necmp1', '2026-04-15', '2026-04-18')];
  assert.equal(pickEvent(overlapping, '2026-04-18').key, '2026necmp1');
});

test('pickEvent falls back to the next event to start', () => {
  assert.equal(pickEvent(SEASON, '2026-12-20').key, '2027marea');
  assert.equal(pickEvent(SEASON, '2027-03-20').key, '2027mepin');
});

test('pickEvent falls back to the most recent event when the season is over', () => {
  assert.equal(pickEvent(SEASON, '2027-06-01').key, '2027mepin');
});

test('pickEvent returns null when there are no events', () => {
  assert.equal(pickEvent([], '2027-03-12'), null);
});
