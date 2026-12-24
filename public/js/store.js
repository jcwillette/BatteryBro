// The battery records: the roster, which battery went in for which match, and
// the test rounds. Everything is kept in the browser's localStorage, so it is
// still there the next time the page is opened on the same device.
//
// Shape of the saved data:
//   batteries: [{ id, name, best, rank, active, addedAt }]
// `rank` is the crew's own order, 1 for the first pick, or null when unranked.
//   uses:      [{ id, eventKey, matchId, label, date, time, batteryId, beak, inBot, endBeak, outAt, notes, robotNotes }]
// In a match log, `beak` is the Battery Beak voltage before the match, `inBot`
// the voltage shown in the robot, and `endBeak` the Battery Beak voltage after
// the match. `notes` is about the battery; `robotNotes` is about the robot:
// what happened that match and what was changed since the one before.
// `endBeak` and `robotNotes` were added later and are only saved when filled
// in, so a log made before them is unchanged. A practice match has a matchId that starts with "x-".
//   rounds:    [{ id, eventKey, date, time, readings: [{ batteryId, volts, notes }] }]
//   events:    { [eventKey]: { key, name, start_date, end_date } }
// The storage names below say "battery-bro", the app's first name, so that
// records saved before it was renamed Payday are still found.
// Voltages are numbers or null. Dates are "YYYY-MM-DD". Times are saved as 24-hour "HH:MM" and shown as 12-hour.

const STORAGE_KEY = 'battery-bro.data';
export const DATA_VERSION = 1;

/** Used for records made while no event is selected. */
export const NO_EVENT = { key: 'none', name: 'No event', start_date: '', end_date: '' };

export function emptyData() {
  return { version: DATA_VERSION, batteries: [], uses: [], rounds: [], events: {} };
}

export function newId() {
  return globalThis.crypto?.randomUUID?.() ?? `id-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

// ---------- reading what was typed ----------

/**
 * A typed voltage. Returns a number, null for an empty box, or NaN when the
 * text is not a believable battery voltage (0 to 20 V).
 */
export function parseVolts(text) {
  const trimmed = String(text ?? '').trim().replace(',', '.').replace(/\s*v$/i, '');
  if (!trimmed) return null;
  if (!/^\d{1,2}(\.\d{1,3})?$/.test(trimmed)) return NaN;
  const value = Number(trimmed);
  return value > 0 && value <= 20 ? value : NaN;
}

/**
 * A typed time -> the saved 24-hour form "HH:MM". Null when empty, NaN when wrong.
 * Reads 12-hour times ("2:05 PM", "2:05p", "205pm", "2pm") and 24-hour ones
 * ("14:05", "1405"). With no AM or PM, 1:00 to 6:59 is taken as the afternoon,
 * since no pit is open at night; type "AM" or a leading zero ("02:05") to mean the night.
 */
export function parseClock(text) {
  const trimmed = String(text ?? '').trim().toLowerCase();
  if (!trimmed) return null;
  const found = /^(\d{1,2})(?:[:.]?(\d{2}))?\s*(am?|pm?|a\.m\.|p\.m\.)?$/.exec(trimmed);
  if (!found || (!found[2] && !found[3])) return NaN;
  let hour = Number(found[1]);
  const minute = Number(found[2] ?? 0);
  const half = found[3]?.[0];
  if (minute > 59) return NaN;
  if (half) {
    if (hour < 1 || hour > 12) return NaN;
    hour = (hour % 12) + (half === 'p' ? 12 : 0);
  } else if (hour > 23) {
    return NaN;
  } else if (found[1].length === 1 && hour >= 1 && hour <= 6) {
    hour += 12;
  }
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

/** A saved time as shown on screen: "14:05" -> "2:05 PM". Anything else is returned as it is. */
export function formatClock(time) {
  const found = /^(\d\d):(\d\d)$/.exec(time ?? '');
  if (!found) return time ?? '';
  const hour = Number(found[1]);
  return `${hour % 12 || 12}:${found[2]} ${hour < 12 ? 'AM' : 'PM'}`;
}

/** 13.3 -> "13.3", 12.96 -> "12.96", 14 -> "14.0". */
export function formatVolts(value) {
  if (!Number.isFinite(value)) return '';
  const text = value.toFixed(2);
  return text.endsWith('0') ? text.slice(0, -1) : text;
}

// ---------- saving ----------

/** Fill in anything missing, so old or hand-edited files still load. */
export function tidyData(raw) {
  const data = emptyData();
  if (!raw || typeof raw !== 'object') return data;
  const text = (v) => (typeof v === 'string' ? v : '');
  const volts = (v) => (Number.isFinite(v) ? v : null);
  for (const b of Array.isArray(raw.batteries) ? raw.batteries : []) {
    if (!b?.id || !text(b.name).trim()) continue;
    data.batteries.push({
      id: String(b.id),
      name: b.name.trim(),
      best: Boolean(b.best),
      rank: Number.isInteger(b.rank) && b.rank > 0 ? b.rank : null,
      active: b.active !== false,
      addedAt: text(b.addedAt),
    });
  }
  tidyRanks(data);
  const known = new Set(data.batteries.map((b) => b.id));
  for (const u of Array.isArray(raw.uses) ? raw.uses : []) {
    if (!u?.id || !u.eventKey || !u.matchId) continue;
    const use = {
      id: String(u.id),
      eventKey: String(u.eventKey),
      matchId: String(u.matchId),
      label: text(u.label) || String(u.matchId),
      date: text(u.date),
      time: text(u.time),
      batteryId: known.has(u.batteryId) ? u.batteryId : null,
      beak: volts(u.beak),
      inBot: volts(u.inBot),
      outAt: text(u.outAt),
      notes: text(u.notes),
    };
    if (Number.isFinite(u.endBeak)) use.endBeak = u.endBeak;
    if (text(u.robotNotes).trim()) use.robotNotes = u.robotNotes.trim();
    data.uses.push(use);
  }
  for (const r of Array.isArray(raw.rounds) ? raw.rounds : []) {
    if (!r?.id || !r.eventKey) continue;
    const readings = (Array.isArray(r.readings) ? r.readings : [])
      .filter((x) => known.has(x?.batteryId))
      .map((x) => ({ batteryId: x.batteryId, volts: volts(x.volts), notes: text(x.notes) }));
    data.rounds.push({
      id: String(r.id),
      eventKey: String(r.eventKey),
      date: text(r.date),
      time: text(r.time),
      readings,
    });
  }
  for (const [key, e] of Object.entries(raw.events && typeof raw.events === 'object' ? raw.events : {})) {
    data.events[key] = {
      key,
      name: text(e?.name) || key,
      start_date: text(e?.start_date),
      end_date: text(e?.end_date),
    };
  }
  return data;
}

/** The saved data, or null when nothing has ever been saved on this device. */
export function loadData(storage = globalThis.localStorage) {
  try {
    const saved = storage.getItem(STORAGE_KEY);
    return saved ? tidyData(JSON.parse(saved)) : null;
  } catch {
    return null;
  }
}

/** Returns false when the browser refused to save (storage blocked or full). */
export function saveData(data, storage = globalThis.localStorage) {
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(data));
    return true;
  } catch {
    return false;
  }
}

// ---------- roster ----------

const sameName = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();

export const findBattery = (data, id) => data.batteries.find((b) => b.id === id) ?? null;

/** Why a name cannot be used, or '' when it is fine. `exceptId` is the battery being renamed. */
export function nameProblem(data, name, exceptId = null) {
  const trimmed = String(name ?? '').trim();
  if (!trimmed) return 'Give the battery a name.';
  if (trimmed.length > 40) return 'Keep the name to 40 characters or fewer.';
  const clash = data.batteries.find((b) => b.id !== exceptId && sameName(b.name, trimmed));
  if (clash) {
    return clash.active
      ? `There is already a battery called ${clash.name}.`
      : `${clash.name} is off the roster. Put it back instead of adding it again.`;
  }
  return '';
}

export function addBattery(data, name, today = '') {
  const problem = nameProblem(data, name);
  if (problem) return { problem };
  const battery = { id: newId(), name: name.trim(), best: false, rank: null, active: true, addedAt: today };
  data.batteries.push(battery);
  return { battery };
}

/** How many match logs and test readings mention a battery. */
export function historyCount(data, id) {
  const uses = data.uses.filter((u) => u.batteryId === id).length;
  const readings = data.rounds.reduce(
    (sum, r) => sum + r.readings.filter((x) => x.batteryId === id).length,
    0,
  );
  return uses + readings;
}

/** Remove a battery and every record of it. */
export function deleteBattery(data, id) {
  data.batteries = data.batteries.filter((b) => b.id !== id);
  data.uses = data.uses.filter((u) => u.batteryId !== id);
  for (const round of data.rounds) round.readings = round.readings.filter((x) => x.batteryId !== id);
  data.rounds = data.rounds.filter((r) => r.readings.length);
  tidyRanks(data);
}

const byName = (a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' });

/** Ranked batteries in rank order, then best batteries, then by name. */
export function sortRoster(batteries) {
  return [...batteries].sort(
    (a, b) =>
      (a.rank ?? Infinity) - (b.rank ?? Infinity) || Number(b.best) - Number(a.best) || byName(a, b),
  );
}

// ---------- ranking ----------

/** The ranked batteries, first pick first. Only batteries on the roster hold a rank. */
export const rankedBatteries = (data) =>
  data.batteries.filter((b) => b.active && b.rank != null).sort((a, b) => a.rank - b.rank || byName(a, b));

/** Take ranks off retired batteries and close any gaps, so ranks run 1, 2, 3. */
export function tidyRanks(data) {
  const ranked = rankedBatteries(data);
  for (const battery of data.batteries) battery.rank = null;
  ranked.forEach((battery, index) => {
    battery.rank = index + 1;
  });
}

/**
 * Put a battery at a rank (1 is the first pick), moving the others down to
 * make room. A rank of null takes it out of the ranking.
 */
export function setRank(data, id, rank) {
  const battery = findBattery(data, id);
  if (!battery) return;
  const others = rankedBatteries(data).filter((b) => b !== battery);
  battery.rank = null;
  if (rank != null && battery.active) {
    const place = Math.min(Math.max(Math.round(rank), 1), others.length + 1);
    others.splice(place - 1, 0, battery);
  }
  others.forEach((b, index) => {
    b.rank = index + 1;
  });
}

export const activeRoster = (data) => sortRoster(data.batteries.filter((b) => b.active));
export const offRoster = (data) => sortRoster(data.batteries.filter((b) => !b.active));

// ---------- match log ----------

export const findUse = (data, eventKey, matchId) =>
  data.uses.find((u) => u.eventKey === eventKey && u.matchId === matchId) ?? null;

/** Add or replace the log for one match. An entry with nothing in it is removed. */
export function saveUse(data, entry) {
  const existing = findUse(data, entry.eventKey, entry.matchId);
  const use = {
    id: existing?.id ?? newId(),
    eventKey: entry.eventKey,
    matchId: entry.matchId,
    label: entry.label,
    date: entry.date ?? existing?.date ?? '',
    time: entry.time ?? existing?.time ?? '',
    batteryId: entry.batteryId || null,
    beak: entry.beak ?? null,
    inBot: entry.inBot ?? null,
    outAt: entry.outAt ?? '',
    notes: (entry.notes ?? '').trim(),
  };
  if (entry.endBeak != null) use.endBeak = entry.endBeak;
  if ((entry.robotNotes ?? '').trim()) use.robotNotes = entry.robotNotes.trim();
  data.uses = data.uses.filter((u) => u !== existing);
  const blank =
    !use.batteryId && use.beak == null && use.inBot == null && use.endBeak == null &&
    !use.outAt && !use.notes && !use.robotNotes;
  if (blank && !entry.keepBlank) return null;
  data.uses.push(use);
  return use;
}

export function deleteUse(data, eventKey, matchId) {
  data.uses = data.uses.filter((u) => !(u.eventKey === eventKey && u.matchId === matchId));
}

/** Whether a match log is for a practice match (its match id starts with "x-"). */
export const isPractice = (use) => String(use?.matchId ?? '').startsWith('x-');

// ---------- test rounds ----------

const stamp = (record) => `${record.date} ${record.time}`;

/** An event's test rounds, oldest first. */
export const eventRounds = (data, eventKey) =>
  data.rounds.filter((r) => r.eventKey === eventKey).sort((a, b) => stamp(a).localeCompare(stamp(b)));

/** Add or replace a round. Readings with no voltage and no note are dropped. */
export function saveRound(data, entry) {
  const readings = entry.readings
    .filter((x) => x.volts != null || (x.notes ?? '').trim())
    .map((x) => ({ batteryId: x.batteryId, volts: x.volts ?? null, notes: (x.notes ?? '').trim() }));
  data.rounds = data.rounds.filter((r) => r.id !== entry.id);
  if (!readings.length) return null;
  const round = {
    id: entry.id ?? newId(),
    eventKey: entry.eventKey,
    date: entry.date,
    time: entry.time,
    readings,
  };
  data.rounds.push(round);
  return round;
}

export function deleteRound(data, id) {
  data.rounds = data.rounds.filter((r) => r.id !== id);
}

// ---------- events ----------

export function rememberEvent(data, event) {
  if (!event?.key) return false;
  const saved = data.events[event.key];
  const next = {
    key: event.key,
    name: event.name ?? event.key,
    start_date: event.start_date ?? '',
    end_date: event.end_date ?? '',
  };
  if (saved && JSON.stringify(saved) === JSON.stringify(next)) return false;
  data.events[event.key] = next;
  return true;
}

/** Events that have records, newest first, as { key, name, start_date }. */
export function eventsWithRecords(data) {
  const keys = new Set([...data.uses.map((u) => u.eventKey), ...data.rounds.map((r) => r.eventKey)]);
  return [...keys]
    .map((key) => data.events[key] ?? (key === NO_EVENT.key ? NO_EVENT : { key, name: key, start_date: '', end_date: '' }))
    .sort((a, b) => b.start_date.localeCompare(a.start_date) || a.key.localeCompare(b.key));
}

// ---------- statistics ----------

const average = (values) =>
  values.length ? values.reduce((sum, v) => sum + v, 0) / values.length : null;

/**
 * One battery's numbers, for one event or (eventKey null) for every event:
 * { matches, avgBeak, avgInBot, avgEndBeak, tests, avgTest, last }.
 * Practice and competition matches are counted together.
 * `last` is the newest voltage taken off the robot (a beak reading before a
 * match or a test), as { volts, date, time }, or null.
 */
export function batteryStats(data, batteryId, eventKey = null) {
  const inScope = (record) => eventKey == null || record.eventKey === eventKey;
  const uses = data.uses.filter((u) => u.batteryId === batteryId && inScope(u));
  const tests = [];
  for (const round of data.rounds) {
    if (!inScope(round)) continue;
    for (const reading of round.readings) {
      if (reading.batteryId === batteryId && reading.volts != null) {
        tests.push({ volts: reading.volts, date: round.date, time: round.time });
      }
    }
  }
  const beaks = uses.filter((u) => u.beak != null);
  const readings = [...tests, ...beaks.map((u) => ({ volts: u.beak, date: u.date, time: u.time }))];
  readings.sort((a, b) => stamp(a).localeCompare(stamp(b)));
  return {
    matches: uses.length,
    avgBeak: average(beaks.map((u) => u.beak)),
    avgInBot: average(uses.filter((u) => u.inBot != null).map((u) => u.inBot)),
    avgEndBeak: average(uses.filter((u) => u.endBeak != null).map((u) => u.endBeak)),
    tests: tests.length,
    avgTest: average(tests.map((t) => t.volts)),
    last: readings.at(-1) ?? null,
  };
}

/**
 * Everything written about one battery, newest first: the notes on the battery
 * from its match logs and the notes from its test readings, each as
 * { date, time, eventKey, label, notes }. `label` is the match, or 'Test'.
 */
export function batteryNotes(data, batteryId) {
  const out = [];
  for (const u of data.uses) {
    if (u.batteryId === batteryId && u.notes) {
      out.push({ date: u.date, time: u.time, eventKey: u.eventKey, label: u.label, notes: u.notes });
    }
  }
  for (const r of data.rounds) {
    for (const x of r.readings) {
      if (x.batteryId === batteryId && x.notes) {
        out.push({ date: r.date, time: r.time, eventKey: r.eventKey, label: 'Test', notes: x.notes });
      }
    }
  }
  return out.sort((a, b) => stamp(b).localeCompare(stamp(a)));
}

/** One battery's numbers at each event it has records for, newest event first. */
export function batteryByEvent(data, batteryId) {
  return eventsWithRecords(data)
    .map((event) => ({ event, stats: batteryStats(data, batteryId, event.key) }))
    .filter(({ stats }) => stats.matches || stats.tests);
}

// ---------- backup ----------

export function exportJson(data) {
  return JSON.stringify({ app: 'payday', ...data }, null, 2);
}

// Backups made while the app was called Battery Bro are still read.
const BACKUP_NAMES = ['payday', 'battery-bro'];

/** Read a backup file. Returns { data } or { problem }. */
export function importJson(text) {
  let raw;
  try {
    raw = JSON.parse(text);
  } catch {
    return { problem: 'That file is not a Payday backup.' };
  }
  if (!BACKUP_NAMES.includes(raw?.app) || !Array.isArray(raw.batteries)) {
    return { problem: 'That file is not a Payday backup.' };
  }
  return { data: tidyData(raw) };
}

const csvCell = (value) => {
  const text = value == null ? '' : String(value);
  // A leading = + - @ would be run as a formula by a spreadsheet.
  const safe = /^[=+\-@]/.test(text) ? `'${text}` : text;
  return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};

/** Every record as one spreadsheet table, oldest first. */
export function toCsv(data) {
  const name = (id) => findBattery(data, id)?.name ?? '';
  const eventName = (key) => data.events[key]?.name ?? (key === NO_EVENT.key ? NO_EVENT.name : key);
  const rows = [];
  for (const u of data.uses) {
    rows.push([eventName(u.eventKey), u.date, u.time, isPractice(u) ? 'Practice match' : 'Comp match', u.label,
      name(u.batteryId), formatVolts(u.beak), formatVolts(u.inBot), formatVolts(u.endBeak), u.outAt, u.notes, u.robotNotes ?? '']);
  }
  for (const r of data.rounds) {
    for (const x of r.readings) {
      rows.push([eventName(r.eventKey), r.date, r.time, 'Test', '', name(x.batteryId),
        formatVolts(x.volts), '', '', '', x.notes, '']);
    }
  }
  rows.sort((a, b) => `${a[1]} ${a[2]}`.localeCompare(`${b[1]} ${b[2]}`));
  const header = ['Event', 'Date', 'Time', 'Kind', 'Match', 'Battery', 'Pre-match beak V', 'In bot V', 'End-match beak V',
    'Out of bot', 'Notes on battery', 'Notes on robot'];
  return [header, ...rows].map((row) => row.map(csvCell).join(',')).join('\r\n') + '\r\n';
}
