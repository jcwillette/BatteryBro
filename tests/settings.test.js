import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  DEFAULT_SETTINGS,
  buildShareLink,
  cleanTeam,
  loadSettings,
  parseHash,
  saveSettings,
} from '../public/js/settings.js';

/** A stand-in for the browser's localStorage. */
function fakeStorage(initial = {}) {
  const data = new Map(Object.entries(initial));
  return {
    getItem: (k) => (data.has(k) ? data.get(k) : null),
    setItem: (k, v) => data.set(k, String(v)),
  };
}

test('cleanTeam keeps digits and falls back to 5687', () => {
  assert.equal(cleanTeam('frc 125'), '125');
  assert.equal(cleanTeam(''), '5687');
  assert.equal(cleanTeam(undefined), '5687');
});

test('settings default to team 5687 and the demo event', () => {
  const settings = loadSettings(fakeStorage());
  assert.deepEqual(settings, { ...DEFAULT_SETTINGS });
  assert.equal(settings.team, '5687');
  assert.equal(settings.eventKey, 'demo');
});

test('a set-up link from a device on Automatic takes the other device off the demo', () => {
  const link = buildShareLink('https://example.test/', { ...DEFAULT_SETTINGS, eventKey: 'auto' });
  assert.equal(parseHash(new URL(link).hash).eventKey, 'auto');
});

test('settings survive a save and load', () => {
  const storage = fakeStorage();
  saveSettings({ ...DEFAULT_SETTINGS, apiKey: 'abc', view: 'practice' }, storage);
  const settings = loadSettings(storage);
  assert.equal(settings.apiKey, 'abc');
  assert.equal(settings.view, 'practice');
});

test('a device that was left on the old Tests tab opens on Battery data', () => {
  const storage = fakeStorage();
  saveSettings({ ...DEFAULT_SETTINGS, view: 'tests' }, storage);
  assert.equal(loadSettings(storage).view, 'batteries');
  saveSettings({ ...DEFAULT_SETTINGS, view: 'nonsense' }, storage);
  assert.equal(loadSettings(storage).view, 'matches');
});

test('corrupt saved settings fall back to defaults', () => {
  const storage = fakeStorage({ 'friends-and-foes.settings': '{not json' });
  assert.deepEqual(loadSettings(storage), { ...DEFAULT_SETTINGS });
});

test('parseHash reads the key, team and event from a link', () => {
  assert.deepEqual(parseHash('#key=abc123&team=125&event=2027MEPIN'), {
    apiKey: 'abc123',
    team: '125',
    eventKey: '2027mepin',
  });
});

test('parseHash ignores an empty or malformed link', () => {
  assert.deepEqual(parseHash(''), {});
  assert.deepEqual(parseHash('#'), {});
  assert.deepEqual(parseHash('#event=<script>'), {});
});

test('buildShareLink round-trips through parseHash', () => {
  const settings = { ...DEFAULT_SETTINGS, apiKey: 'a b+c', team: '125', eventKey: '2027mepin' };
  const link = buildShareLink('https://example.test/app/', settings);
  assert.ok(link.startsWith('https://example.test/app/#'));
  assert.deepEqual(parseHash(new URL(link).hash), {
    apiKey: 'a b+c',
    team: '125',
    eventKey: '2027mepin',
  });
});

test('buildShareLink leaves out defaults', () => {
  const link = buildShareLink('https://example.test/', { ...DEFAULT_SETTINGS, apiKey: 'abc' });
  assert.equal(link, 'https://example.test/#key=abc');
  assert.equal(buildShareLink('https://example.test/', { ...DEFAULT_SETTINGS }), 'https://example.test/');
});

test('effectiveApiKey prefers the key saved on the device', async () => {
  const { effectiveApiKey } = await import('../public/js/settings.js');
  assert.equal(effectiveApiKey({ apiKey: ' mine ' }, 'built-in'), 'mine');
});

test('effectiveApiKey falls back to the built-in key', async () => {
  const { effectiveApiKey } = await import('../public/js/settings.js');
  assert.equal(effectiveApiKey({ apiKey: '' }, 'built-in'), 'built-in');
  assert.equal(effectiveApiKey({ apiKey: '' }, ''), '');
  assert.equal(effectiveApiKey({ apiKey: '' }), '');
});

test('FIRST sign-in: a saved pair wins, then the built-in pair, else none', async () => {
  const { effectiveFirst } = await import('../public/js/settings.js');
  const saved = { firstUsername: ' me ', firstKey: 'mine' };
  assert.deepEqual(effectiveFirst(saved, 'built', 'in'), { username: 'me', key: 'mine' });
  assert.deepEqual(effectiveFirst({ firstUsername: 'me', firstKey: '' }, 'built', 'in'), {
    username: 'built',
    key: 'in',
  });
  assert.equal(effectiveFirst(DEFAULT_SETTINGS, '', ''), null);
  assert.equal(effectiveFirst(null, 'built', ''), null);
});

test('the scout link carries the FIRST sign-in', () => {
  const link = buildShareLink('https://x.test/', {
    ...DEFAULT_SETTINGS,
    firstUsername: 'me',
    firstKey: 'k1',
    apiKey: 'k2',
  });
  assert.deepEqual(parseHash(new URL(link).hash), { firstUsername: 'me', firstKey: 'k1', apiKey: 'k2' });
  // Half a pair is ignored.
  assert.deepEqual(parseHash('#user=me'), {});
});
