// Sharing the battery records between devices.
//
// Each device keeps its own full copy of the records (store.js), so the page
// still works with no internet. This file keeps those copies the same by way
// of one shared copy in the cloud (cloud.js).
//
// The records are shared one at a time, not as one big file. Every battery,
// match log, test round and event is a "record" with its own address (path),
// and the time it was last changed (`t`, milliseconds since 1970):
//
//   batteries/<battery id>        { t, v: { id, name, best, rank, active, addedAt } }
//   uses/<event key|match id>     { t, v: { ...the match log } }
//   rounds/<round id>             { t, v: { ...the test round } }
//   events/<event key>            { t, v: { key, name, start_date, end_date } }
//
// When two devices changed the same record, the newer change wins. A deleted
// record is kept as { t } with no `v`, so that a device that was offline does
// not bring it back. Two devices that log the same match share one address,
// so they end up with one log, not two.
//
// The demo event always happens "today" on each device, so its records are
// shared with their day counted from the demo's first day ("D+0", "D+1")
// in place of a date, and the demo event itself is not shared.

import { DEMO_KEY, addDays, daysBetween } from './demo.js';
import { tidyData } from './store.js';

const STORAGE_KEY = 'battery-bro.sync';
const KINDS = ['batteries', 'uses', 'rounds', 'events'];
const RECORD_PATH = /^(batteries|uses|rounds|events)\/[^/]+$/;

// Times given to records that were on a device before it first shared:
// unchanged first-run records lose to anything, edited ones beat only those.
const T_SEED = 1;
const T_BEFORE_SHARING = 2;

const RETRY_MS = [5_000, 15_000, 30_000, 60_000];

/** Make any text safe to use in an address: only letters, digits, "_" and "-" pass as they are. */
export const safeKey = (text) =>
  String(text).replace(/[^A-Za-z0-9_-]/g, (c) => `~${c.charCodeAt(0).toString(16).padStart(4, '0')}`);

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// ---------- records <-> the saved data ----------

/** Every shared record in the data, as { address: record }. */
export function flatten(data) {
  const flat = {};
  for (const b of data.batteries) flat[`batteries/${safeKey(b.id)}`] = b;
  const demoStart = data.events[DEMO_KEY]?.start_date;
  const shared = (record) => (record.eventKey === DEMO_KEY ? { ...record, date: demoDay(record.date, demoStart) } : record);
  for (const u of data.uses) flat[`uses/${safeKey(`${u.eventKey}|${u.matchId}`)}`] = shared(u);
  for (const r of data.rounds) flat[`rounds/${safeKey(r.id)}`] = shared(r);
  for (const [key, e] of Object.entries(data.events)) {
    if (key !== DEMO_KEY) flat[`events/${safeKey(key)}`] = e;
  }
  return flat;
}

const DATE = /^\d{4}-\d\d-\d\d$/;
const DEMO_DAY = /^D([+-]\d+)$/;

/** A demo record's date as a day of the demo: "2027-03-02" -> "D+1" when the demo starts on 1 March. */
const demoDay = (date, start) => (DATE.test(date) && DATE.test(start ?? '') ? `D${daysBetween(start, date) < 0 ? '' : '+'}${daysBetween(start, date)}` : date);

/** And back, for the day the demo starts on this device. */
const demoDate = (day, start) => (DEMO_DAY.test(day) && DATE.test(start ?? '') ? addDays(start, Number(DEMO_DAY.exec(day)[1])) : day);

const stamp = (record) => `${record.date ?? ''} ${record.time ?? ''}`;

/**
 * Build the saved data from records. `local` supplies the demo event, which
 * is not shared, and with it the date the demo's records fall on here. The
 * result is tidied, so it is always valid.
 */
export function unflatten(flat, local = null) {
  const raw = { batteries: [], uses: [], rounds: [], events: {} };
  for (const path of Object.keys(flat).sort()) {
    const kind = path.slice(0, path.indexOf('/'));
    const record = structuredClone(flat[path]);
    if (kind === 'events') {
      raw.events[record.key] = record;
    } else {
      if (record.eventKey === DEMO_KEY) record.date = demoDate(record.date, local?.events[DEMO_KEY]?.start_date);
      raw[kind].push(record);
    }
  }
  if (local?.events[DEMO_KEY]) raw.events[DEMO_KEY] = local.events[DEMO_KEY];
  raw.uses.sort((a, b) => stamp(a).localeCompare(stamp(b)));
  raw.rounds.sort((a, b) => stamp(a).localeCompare(stamp(b)));
  return tidyData(raw);
}

/**
 * Check one record that came from the cloud and fill in anything missing.
 * Returns null when it is not a usable record for that address.
 */
export function cleanRecord(path, value) {
  if (!RECORD_PATH.test(path) || !value || typeof value !== 'object') return null;
  const kind = path.slice(0, path.indexOf('/'));
  let record = null;
  if (kind === 'batteries') {
    const rank = Number.isInteger(value.rank) && value.rank > 0 ? value.rank : null;
    const tidy = tidyData({ batteries: [{ ...value, rank: null }] }).batteries[0];
    record = tidy ? { ...tidy, rank } : null;
  } else if (kind === 'events') {
    const key = typeof value.key === 'string' ? value.key : '';
    record = key ? tidyData({ events: { [key]: value } }).events[key] : null;
  } else {
    // Stand-in batteries, so the tidy-up does not drop the battery ids.
    const ids = kind === 'uses' ? [value.batteryId] : (Array.isArray(value.readings) ? value.readings : []).map((x) => x?.batteryId);
    const batteries = [...new Set(ids.filter((id) => typeof id === 'string' && id))].map((id) => ({ id, name: 'x' }));
    record = tidyData({ batteries, [kind]: [value] })[kind][0] ?? null;
  }
  return record && addressOf(kind, record) === path ? record : null;
}

function addressOf(kind, record) {
  if (kind === 'uses') return `uses/${safeKey(`${record.eventKey}|${record.matchId}`)}`;
  if (kind === 'events') return `events/${safeKey(record.key)}`;
  return `${kind}/${safeKey(record.id)}`;
}

// ---------- what this device knows ----------
//
// `known` holds the newest version of every record this device has seen, as
// { address: { t, v } } (no `v` when deleted). `pending` lists the addresses
// whose newest version has not reached the cloud yet.

export const emptyState = () => ({ known: {}, pending: {} });

const liveRecords = (known) =>
  Object.fromEntries(Object.entries(known).filter(([, entry]) => entry.v).map(([path, entry]) => [path, entry.v]));

/** The saved data that `known` adds up to. */
export const buildData = (state, local = null) => unflatten(liveRecords(state.known), local);

/**
 * The first time a device shares: take what it already holds. Records that
 * are still exactly the first-run records give way to whatever the cloud has;
 * anything added, edited or deleted on the device since then is kept ahead of
 * another device's untouched first-run copy.
 */
export function firstState(data, seed) {
  const state = emptyState();
  const mine = flatten(data);
  const original = flatten(seed);
  for (const [path, v] of Object.entries(mine)) {
    const t = same(v, original[path]) ? T_SEED : T_BEFORE_SHARING;
    state.known[path] = { t, v: structuredClone(v) };
    state.pending[path] = true;
  }
  for (const path of Object.keys(original)) {
    if (!mine[path]) {
      state.known[path] = { t: T_BEFORE_SHARING };
      state.pending[path] = true;
    }
  }
  return state;
}

/**
 * Note what was changed on this device: compare the data now with the data as
 * it was last built (`base`, from flatten). Returns the number of changes.
 */
export function noteLocalChanges(state, data, base, now) {
  const mine = flatten(data);
  let changes = 0;
  for (const [path, v] of Object.entries(mine)) {
    if (same(v, base[path])) continue;
    state.known[path] = { t: later(state.known[path], now), v: cleanRecord(path, v) ?? structuredClone(v) };
    state.pending[path] = true;
    changes += 1;
  }
  for (const path of Object.keys(base)) {
    if (mine[path]) continue;
    state.known[path] = { t: later(state.known[path], now) };
    state.pending[path] = true;
    changes += 1;
  }
  return changes;
}

// A change made here must count as newer than the version it replaces, even
// if this device's clock is behind the one that made that version.
const later = (entry, now) => Math.max(now, (entry?.t ?? 0) + 1);

/**
 * Take in records from the cloud, as { address: { t, v } }. The newer version
 * of each record wins. `full` means this is the whole shared copy, so anything
 * missing from it is sent again. Returns true when what this device knows changed.
 */
export function mergeRemote(state, records, { full = false } = {}) {
  let changed = false;
  for (const [path, remote] of Object.entries(records)) {
    if (!RECORD_PATH.test(path) || !remote || !Number.isFinite(remote.t)) continue;
    const v = remote.v === undefined || remote.v === null ? null : cleanRecord(path, remote.v);
    if (remote.v != null && !v) continue; // not a record this page understands
    const theirs = v ? { t: remote.t, v } : { t: remote.t };
    const mine = state.known[path];
    if (mine && same(mine, theirs)) {
      delete state.pending[path]; // the cloud has our version
    } else if (!mine || theirs.t > mine.t || (theirs.t === mine.t && JSON.stringify(theirs) > JSON.stringify(mine))) {
      state.known[path] = theirs;
      delete state.pending[path];
      changed = true;
    } else {
      state.pending[path] = true; // ours is newer: send it
    }
  }
  if (full) {
    for (const path of Object.keys(state.known)) {
      if (!records[path]) state.pending[path] = true;
    }
  }
  return changed;
}

/** What to send to the cloud: { address: { t, v } }. */
export const outgoing = (state) =>
  Object.fromEntries(Object.keys(state.pending).filter((p) => state.known[p]).map((p) => [p, state.known[p]]));

/** The cloud took `sent`. Anything changed again since then stays waiting. */
export function markSent(state, sent) {
  for (const [path, entry] of Object.entries(sent)) {
    if (state.known[path]?.t === entry.t) delete state.pending[path];
  }
}

/** Add a backup file's records to the data. Where both have a record, the backup's is used. */
export function addBackup(data, backup) {
  return unflatten({ ...flatten(data), ...flatten(backup) }, data);
}

// ---------- reading what the cloud sends ----------

/**
 * Turn one message from the cloud's live feed into records. A message names
 * a place in the shared copy (`path`) and the data now there. Returns
 * { records, full, unclear }: `full` when it was the whole shared copy, and
 * `unclear` when it changed part of a record, so the whole copy should be
 * read again.
 */
export function readFeed(kind, message) {
  const out = { records: {}, full: false, unclear: false };
  const base = String(message?.path ?? '/');
  const data = message?.data;
  const parts = kind === 'patch'
    ? Object.entries(data && typeof data === 'object' ? data : {}).map(([key, value]) => [`${base}/${key}`, value])
    : [[base, data]];
  for (const [path, value] of parts) {
    const segments = path.split('/').filter(Boolean);
    const isObject = value && typeof value === 'object';
    if (segments.length === 0) {
      if (kind === 'put') out.full = true;
      for (const group of KINDS) {
        for (const [key, record] of Object.entries((isObject && value[group]) || {})) {
          out.records[`${group}/${key}`] = record;
        }
      }
    } else if (segments.length === 1) {
      for (const [key, record] of Object.entries(isObject ? value : {})) {
        out.records[`${segments[0]}/${key}`] = record;
      }
    } else if (segments.length === 2) {
      if (isObject) out.records[segments.join('/')] = value;
      else out.unclear = true;
    } else {
      out.unclear = true;
    }
  }
  return out;
}

// ---------- the part that runs in the page ----------

/**
 * Keeps this device's records and the cloud's the same.
 *
 *   cloud     from cloud.js: { push(records), fetchAll(), listen(onFeed, onUp) }
 *   storage   where to remember what has and has not been sent (localStorage)
 *   seed      the first-run records (seedData())
 *   onRemote  called when another device's changes have arrived; the page
 *             then calls commit() with its data to take them in
 *   onStatus  called when status() changes
 */
export function createSync({ cloud, storage, seed, onRemote = () => {}, onStatus = () => {}, now = Date.now, timers = globalThis }) {
  let state = null;
  let base = null; // flatten() of the data the page holds
  let connected = false;
  let sending = false;
  let caughtUp = false; // the whole cloud copy has been read at least once
  let failures = 0;
  let retryTimer = null;
  let stopListening = null;
  let lastStatus = '';

  try {
    const saved = JSON.parse(storage.getItem(STORAGE_KEY) ?? 'null');
    if (saved?.known && saved?.pending) state = { known: saved.known, pending: saved.pending };
  } catch {
    // Unreadable: start again from the records on the device.
  }

  const remember = () => {
    try {
      storage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      // Storage blocked or full. Sharing still works for this visit.
    }
  };

  /** { waiting, connected }: changes not yet in the cloud, and whether the cloud is reachable. */
  const status = () => ({ waiting: Object.keys(state?.pending ?? {}).length, connected: connected && failures === 0 });

  const tellStatus = () => {
    const text = JSON.stringify(status());
    if (text === lastStatus) return;
    lastStatus = text;
    onStatus(status());
  };

  /**
   * Call with the page's data after anything changed, and to take in what
   * other devices changed. Returns the data to show and save.
   */
  function commit(data) {
    if (!state) {
      state = firstState(data, seed);
    } else {
      // On the first call after the page opens, the data should match what
      // was remembered; anything else was changed here and not yet noted.
      base ??= flatten(buildData(state, data));
      noteLocalChanges(state, data, base, now());
    }
    const merged = buildData(state, data);
    base = structuredClone(flatten(merged)); // a copy: the page changes its data in place
    remember();
    sendSoon();
    tellStatus();
    return merged;
  }

  function takeIn(records, full) {
    if (!state) return;
    const changed = mergeRemote(state, records, { full });
    if (full) caughtUp = true;
    remember();
    if (changed) onRemote();
    if (!failures) sendSoon();
    tellStatus();
  }

  // Sending starts after the caller has finished, never in the middle of it.
  const sendSoon = () => Promise.resolve().then(send);

  async function readAll() {
    takeIn(await cloud.fetchAll(), true);
  }

  async function send() {
    if (sending || !state || !Object.keys(state.pending).length) return;
    sending = true;
    timers.clearTimeout(retryTimer);
    let refused = false;
    try {
      // Before the first send, see what the cloud already holds, so that a
      // new device does not upload records the cloud has newer versions of.
      if (!caughtUp) takeIn(await cloud.fetchAll(), true);
      const sent = outgoing(state);
      if (Object.keys(sent).length) await cloud.push(sent);
      markSent(state, sent);
      failures = 0;
      remember();
    } catch (error) {
      failures += 1;
      refused = error?.status === 401 || error?.status === 403;
      retryTimer = timers.setTimeout(send, RETRY_MS[Math.min(failures, RETRY_MS.length) - 1]);
    }
    sending = false;
    tellStatus();
    if (failures === 0) {
      send(); // anything changed while that was on its way
    } else if (refused && failures === 1) {
      // Refused: the cloud may hold a newer version of one of these records.
      // Reading everything settles which is newer; then send what is left.
      try {
        await readAll();
        failures = 0;
        timers.clearTimeout(retryTimer);
        send();
      } catch {
        // Still unreachable; the retry above covers it.
      }
    }
  }

  function connect() {
    if (stopListening) return;
    stopListening = cloud.listen(
      (kind, message) => {
        const feed = readFeed(kind, message);
        takeIn(feed.records, feed.full);
        if (feed.unclear) readAll().catch(() => {});
      },
      (up) => {
        connected = up;
        if (up && failures) {
          failures = 0;
          send();
        }
        tellStatus();
      },
      // The live feed stalled: read everything once, so nothing is missed.
      () => readAll().catch(() => {}),
    );
  }

  function disconnect() {
    stopListening?.();
    stopListening = null;
    connected = false;
    tellStatus();
  }

  /** Try again now, for example when the internet comes back. */
  function retry() {
    failures = 0;
    send();
  }

  return { commit, connect, disconnect, retry, status };
}
