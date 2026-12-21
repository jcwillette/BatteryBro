import { test } from 'node:test';
import assert from 'node:assert/strict';

import { DEMO_KEY, syncDemo } from '../public/js/demo.js';
import { seedData } from '../public/js/seed.js';
import { addBattery, deleteBattery, deleteUse, findBattery, findUse, saveRound, saveUse, setRank } from '../public/js/store.js';
import { addBackup, cleanRecord, createSync, flatten, readFeed, safeKey, unflatten } from '../public/js/sync.js';

// ---------- a stand-in for the cloud, with Firebase's behaviour ----------

/** Firebase drops nulls and empty lists when it stores data. */
const asStored = (value) => JSON.parse(JSON.stringify(value, (key, v) => (v === null || (Array.isArray(v) && !v.length) ? undefined : v)));

function fakeCloud() {
  const records = {};
  const listeners = new Set();
  const cloud = { records, online: true, pushes: 0 };
  cloud.link = () => ({
    async push(sent) {
      if (!cloud.online) throw new Error('offline');
      // The database's rule: a record's time may never go backwards.
      for (const [path, entry] of Object.entries(sent)) {
        if (records[path] && entry.t < records[path].t) throw Object.assign(new Error('refused'), { status: 401 });
      }
      cloud.pushes += 1;
      const stored = asStored(sent);
      Object.assign(records, stored);
      for (const listener of listeners) listener('patch', { path: '/', data: stored });
    },
    async fetchAll() {
      if (!cloud.online) throw new Error('offline');
      return structuredClone(records);
    },
    listen(onFeed, onUp) {
      const listener = (kind, message) => cloud.online && onFeed(kind, structuredClone(message));
      listeners.add(listener);
      if (cloud.online) {
        onUp(true);
        const all = {};
        for (const [path, entry] of Object.entries(records)) {
          const [kind, key] = path.split('/');
          (all[kind] ??= {})[key] = entry;
        }
        onFeed('put', { path: '/', data: structuredClone(all) });
      }
      return () => listeners.delete(listener);
    },
  });
  return cloud;
}

function memoryStorage() {
  const items = new Map();
  return { getItem: (k) => items.get(k) ?? null, setItem: (k, v) => items.set(k, String(v)) };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

/** A device: its own data, storage and clock, sharing through `cloud`. */
function device(cloud, { clock = { now: 1_000_000 }, storage = memoryStorage(), data = seedData() } = {}) {
  const me = { data, clock, storage, statuses: [] };
  const timers = { setTimeout: () => 0, clearTimeout: () => {} };
  me.sync = createSync({
    cloud: cloud.link(),
    storage,
    seed: seedData(),
    now: () => (clock.now += 1),
    timers,
    onRemote: () => me.save(),
    onStatus: (status) => me.statuses.push(status),
  });
  me.save = () => {
    me.data = me.sync.commit(me.data);
  };
  me.save();
  me.sync.connect();
  return me;
}

const withoutDemoRecords = flatten; // flatten() leaves the demo out

// ---------- addresses and shapes ----------

test('safeKey keeps plain text and encodes the rest', () => {
  assert.equal(safeKey('seed-sb_1'), 'seed-sb_1');
  assert.equal(safeKey('2026nhalt1|qm2'), '2026nhalt1~007cqm2');
  assert.doesNotMatch(safeKey('a.b$c#d[e]f/g'), /[.$#[\]/]/);
});

test('flatten and unflatten give the same data back', () => {
  const data = seedData();
  syncDemo(data, '2027-03-01');
  const flat = flatten(data);
  assert.equal(Object.keys(flat).length, 6 + 10 + 4 + 1 + 2); // the demo adds a round and a match
  assert.equal(flat[`events/${DEMO_KEY}`], undefined);
  assert.deepEqual(flatten(unflatten(flat, data)), flat);
  assert.deepEqual(unflatten(flat, data).events, data.events);
});

test('demo records are shared by day of the demo, not by date', () => {
  const data = seedData();
  syncDemo(data, '2027-03-01');
  saveUse(data, { eventKey: DEMO_KEY, matchId: 'qm62', label: 'Q62', date: '2027-03-02', time: '09:10', batteryId: 'seed-gj' });
  const flat = flatten(data);
  assert.equal(flat['rounds/demo-round-0740'].date, 'D+0');
  assert.equal(flat[`uses/${safeKey('demo|qm62')}`].date, 'D+1');
  assert.equal(data.rounds.find((r) => r.id === 'demo-round-0740').date, '2027-03-01'); // the data itself is untouched

  // On a device where the demo starts on another day, the records land on its days.
  const other = seedData();
  syncDemo(other, '2027-04-10');
  const there = unflatten(flat, other);
  assert.equal(there.rounds.find((r) => r.id === 'demo-round-0740').date, '2027-04-10');
  assert.equal(findUse(there, DEMO_KEY, 'qm62').date, '2027-04-11');
  assert.equal(there.events[DEMO_KEY].start_date, '2027-04-10');
});

test('cleanRecord fills in what the cloud dropped and rejects the wrong address', () => {
  const use = seedData().uses.at(-1); // F2: no in-bot voltage
  const path = `uses/${safeKey(`${use.eventKey}|${use.matchId}`)}`;
  assert.deepEqual(cleanRecord(path, asStored(use)), use);
  assert.equal(cleanRecord('uses/somewhere-else', asStored(use)), null);
  assert.equal(cleanRecord('batteries/x', { id: 'x' }), null);
  assert.equal(cleanRecord('batteries/x', { id: 'x', name: 'X', rank: 3 }).rank, 3);
  assert.equal(cleanRecord('nonsense/x', { id: 'x' }), null);
});

test('readFeed reads whole copies, groups and single records', () => {
  const record = { t: 5, v: { id: 'a' } };
  const whole = readFeed('put', { path: '/', data: { batteries: { a: record }, junk: { z: 1 } } });
  assert.deepEqual(whole, { records: { 'batteries/a': record }, full: true, unclear: false });
  assert.deepEqual(readFeed('put', { path: '/', data: null }), { records: {}, full: true, unclear: false });
  assert.deepEqual(readFeed('patch', { path: '/', data: { 'batteries/a': record } }).records, { 'batteries/a': record });
  assert.deepEqual(readFeed('put', { path: '/batteries/a', data: record }).records, { 'batteries/a': record });
  assert.deepEqual(readFeed('patch', { path: '/batteries', data: { a: record } }).records, { 'batteries/a': record });
  assert.equal(readFeed('put', { path: '/batteries/a/t', data: 9 }).unclear, true);
  assert.equal(readFeed('put', { path: '/batteries/a', data: null }).unclear, true);
});

// ---------- devices sharing ----------

test('a new device uploads the first-run records, and a second one adds nothing', async () => {
  const cloud = fakeCloud();
  const a = device(cloud);
  await settle();
  assert.equal(Object.keys(cloud.records).length, 21);
  assert.deepEqual(a.sync.status(), { waiting: 0, connected: true });
  const pushes = cloud.pushes;
  const b = device(cloud);
  await settle();
  assert.equal(cloud.pushes, pushes);
  assert.deepEqual(b.sync.status(), { waiting: 0, connected: true });
});

test('a change on one device shows on the other', async () => {
  const cloud = fakeCloud();
  const a = device(cloud);
  const b = device(cloud);
  await settle();

  addBattery(a.data, 'Pinkie Pie', '2027-03-01');
  saveUse(a.data, { eventKey: '2027mepin', matchId: 'qm4', label: 'Q4', date: '2027-03-01', time: '09:24', batteryId: 'seed-gj', beak: 13.4, inBot: null, notes: 'fresh' });
  a.save();
  await settle();

  assert.ok(b.data.batteries.some((x) => x.name === 'Pinkie Pie'));
  assert.deepEqual(findUse(b.data, '2027mepin', 'qm4'), findUse(a.data, '2027mepin', 'qm4'));
  assert.deepEqual(withoutDemoRecords(a.data), withoutDemoRecords(b.data));
});

test('a deleted record stays deleted, also for a device that was away', async () => {
  const cloud = fakeCloud();
  const a = device(cloud);
  const storage = memoryStorage();
  let b = device(cloud, { storage });
  await settle();
  b.sync.disconnect();
  const saved = b.data;

  deleteUse(a.data, '2026nhalt1', 'qm2');
  deleteBattery(a.data, 'seed-ra');
  a.save();
  await settle();

  b = device(cloud, { storage, data: saved }); // the page is opened again
  await settle();
  assert.equal(findUse(b.data, '2026nhalt1', 'qm2'), null);
  assert.equal(findBattery(b.data, 'seed-ra'), null);
  assert.deepEqual(withoutDemoRecords(a.data), withoutDemoRecords(b.data));

  const c = device(cloud); // a brand-new device, starting from the first-run records
  await settle();
  assert.equal(findBattery(c.data, 'seed-ra'), null);
  assert.equal(findUse(c.data, '2026nhalt1', 'qm2'), null);
});

test('changes made offline are kept and sent when the connection returns', async () => {
  const cloud = fakeCloud();
  const a = device(cloud);
  const b = device(cloud);
  await settle();

  cloud.online = false;
  saveRound(a.data, { eventKey: '2027mepin', date: '2027-03-01', time: '07:40', readings: [{ batteryId: 'seed-sb', volts: 13.5 }] });
  a.save();
  await settle();
  assert.equal(a.sync.status().waiting, 1);
  assert.equal(a.sync.status().connected, false);
  assert.equal(b.data.rounds.length, 4);

  // The page is closed and opened again while still offline: nothing is lost.
  const reopened = device(cloud, { storage: a.storage, data: a.data, clock: a.clock });
  assert.equal(reopened.sync.status().waiting, 1);

  cloud.online = true;
  reopened.sync.retry();
  await settle();
  assert.equal(reopened.sync.status().waiting, 0);
  assert.equal(b.data.rounds.length, 5);
});

test('when two devices change the same record, the later change wins on both', async () => {
  const cloud = fakeCloud();
  const a = device(cloud, { clock: { now: 1_000_000 } });
  const b = device(cloud, { clock: { now: 2_000_000 } });
  await settle();

  cloud.online = false;
  findBattery(a.data, 'seed-sb').name = 'Sweetie Belle';
  a.save();
  findBattery(b.data, 'seed-sb').name = 'Sweetie B';
  b.save();
  findBattery(a.data, 'seed-gj').best = true; // a different record: both changes survive
  a.save();
  cloud.online = true;
  a.sync.retry();
  await settle();
  b.sync.retry();
  await settle();
  a.sync.retry();
  await settle();

  for (const d of [a, b]) {
    assert.equal(findBattery(d.data, 'seed-sb').name, 'Sweetie B');
    assert.equal(findBattery(d.data, 'seed-gj').best, true);
    assert.equal(d.sync.status().waiting, 0);
  }
});

test('a send the cloud refuses as out of date is settled by reading the cloud', async () => {
  const cloud = fakeCloud();
  const a = device(cloud, { clock: { now: 1_000_000 } });
  await settle();
  a.sync.disconnect(); // a does not hear about b's change
  const b = device(cloud, { clock: { now: 5_000_000 } });
  await settle();
  findBattery(b.data, 'seed-sb').name = 'Newer';
  b.save();
  await settle();

  // a's clock is behind, so its change to the same record is out of date
  // and the cloud refuses the whole send...
  findBattery(a.data, 'seed-sb').name = 'Older';
  findBattery(a.data, 'seed-ct').best = true;
  a.save();
  await settle();
  // ...so a reads the cloud, takes b's newer name, and sends the rest.
  assert.equal(findBattery(a.data, 'seed-sb').name, 'Newer');
  assert.equal(findBattery(b.data, 'seed-sb').name, 'Newer');
  assert.equal(findBattery(b.data, 'seed-ct').best, true);
  assert.equal(a.sync.status().waiting, 0);
});

test('two devices logging the same match end up with one log', async () => {
  const cloud = fakeCloud();
  const a = device(cloud, { clock: { now: 1_000_000 } });
  const b = device(cloud, { clock: { now: 2_000_000 } });
  await settle();
  const entry = { eventKey: '2027mepin', matchId: 'qm9', label: 'Q9', date: '2027-03-01', time: '10:00' };
  saveUse(a.data, { ...entry, batteryId: 'seed-sb', beak: 13.1 });
  saveUse(b.data, { ...entry, batteryId: 'seed-gj', beak: 13.6 });
  a.save();
  b.save();
  await settle();
  for (const d of [a, b]) {
    const logs = d.data.uses.filter((u) => u.eventKey === '2027mepin' && u.matchId === 'qm9');
    assert.equal(logs.length, 1);
    assert.equal(logs[0].batteryId, 'seed-gj');
  }
});

test('ranks stay in step across devices', async () => {
  const cloud = fakeCloud();
  const a = device(cloud);
  const b = device(cloud);
  await settle();
  setRank(a.data, 'seed-ct', 1);
  setRank(a.data, 'seed-sb', 1);
  a.save();
  await settle();
  assert.equal(findBattery(b.data, 'seed-sb').rank, 1);
  assert.equal(findBattery(b.data, 'seed-ct').rank, 2);
});

test('records made before sharing was switched on are kept', async () => {
  const cloud = fakeCloud();
  const first = device(cloud); // uploads the untouched first-run records
  await settle();

  const old = seedData(); // a device used before sharing existed
  findBattery(old, 'seed-aj').name = 'Applejack';
  addBattery(old, 'Fluttershy', '2026-12-01');
  deleteUse(old, '2026nhalt1', 'f2');
  const late = device(cloud, { data: old });
  await settle();

  for (const d of [first, late]) {
    assert.equal(findBattery(d.data, 'seed-aj').name, 'Applejack');
    assert.ok(d.data.batteries.some((x) => x.name === 'Fluttershy'));
    assert.equal(findUse(d.data, '2026nhalt1', 'f2'), null);
  }
});

test('the demo event is shared too', async () => {
  const cloud = fakeCloud();
  const start = () => {
    const data = seedData();
    syncDemo(data, '2027-03-01');
    return data;
  };
  const a = device(cloud, { data: start() });
  const b = device(cloud, { data: start() });
  await settle();
  const pushes = cloud.pushes;
  saveUse(a.data, { eventKey: DEMO_KEY, matchId: 'qm4', label: 'Q4', date: '2027-03-01', time: '09:24', batteryId: 'seed-gj', beak: 13 });
  a.save();
  await settle();
  assert.deepEqual(findUse(b.data, DEMO_KEY, 'qm4'), findUse(a.data, DEMO_KEY, 'qm4'));
  assert.equal(cloud.pushes, pushes + 1);

  // The next day, both devices move the demo to the new day; nothing needs sending.
  for (const d of [a, b]) {
    syncDemo(d.data, '2027-03-02');
    d.save();
  }
  await settle();
  assert.equal(cloud.pushes, pushes + 1);
  assert.equal(findUse(b.data, DEMO_KEY, 'qm4').date, '2027-03-02');
});

test('if the cloud copy is emptied, the devices fill it again', async () => {
  const cloud = fakeCloud();
  const a = device(cloud);
  await settle();
  for (const path of Object.keys(cloud.records)) delete cloud.records[path];
  a.sync.disconnect();
  a.sync.connect();
  await settle();
  assert.equal(Object.keys(cloud.records).length, 21);
});

test('unusable records in the cloud are ignored', async () => {
  const cloud = fakeCloud();
  cloud.records['batteries/bad'] = { t: 9e15, v: { id: 'other', name: 'Wrong address' } };
  cloud.records['batteries/seed-sb'] = { t: 'soon', v: { id: 'seed-sb', name: 'Bad time' } };
  cloud.records['uses/whatever'] = 'text';
  const a = device(cloud);
  await settle();
  assert.equal(a.data.batteries.length, 6);
  assert.equal(findBattery(a.data, 'seed-sb').name, 'Sweetie Bell');
});

test('adding a backup keeps what is here and uses the backup where both have a record', () => {
  const here = seedData();
  syncDemo(here, '2027-03-01');
  addBattery(here, 'Only here', '2027-03-01');
  const backup = seedData();
  findBattery(backup, 'seed-sb').name = 'From the backup';
  deleteUse(backup, '2026nhalt1', 'qm2');
  const merged = addBackup(here, backup);
  assert.ok(merged.batteries.some((x) => x.name === 'Only here'));
  assert.equal(findBattery(merged, 'seed-sb').name, 'From the backup');
  assert.ok(findUse(merged, '2026nhalt1', 'qm2'));
  assert.ok(merged.events[DEMO_KEY]);
});
