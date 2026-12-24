// Page wiring: loads the match schedule, draws the three views (Practice
// match, Comp match, Battery data) and the dialogs that log to them. The records themselves
// are handled in store.js.

import { createCloud } from './cloud.js';
import { CLOUD_URL } from './cloud-config.js';
import { BUILD, BUILT_IN_API_KEY, BUILT_IN_FIRST_KEY, BUILT_IN_FIRST_USERNAME } from './config.js';
import { DEMO_KEY, demoEvent, demoMatches, isDemo, releaseDemoPractice, syncDemo, withoutDemo } from './demo.js';
import { localDate, pickEvent, sortEvents } from './events.js';
import * as first from './first.js';
import { nextMatch, teamKey, teamMatches } from './matches.js';
import { seedData } from './seed.js';
import {
  buildShareLink,
  cleanTeam,
  effectiveApiKey,
  effectiveFirst,
  loadSettings,
  parseHash,
  saveSettings,
} from './settings.js';
import { SOURCE_NAMES, askWithBackup } from './source.js';
import {
  NO_EVENT,
  activeRoster,
  addBattery,
  batteryByEvent,
  batteryNotes,
  batteryStats,
  deleteBattery,
  deleteRound,
  deleteUse,
  eventRounds,
  eventsWithRecords,
  exportJson,
  findBattery,
  findUse,
  formatClock,
  formatVolts,
  historyCount,
  importJson,
  isPractice,
  loadData,
  nameProblem,
  newId,
  offRoster,
  rankedBatteries,
  parseClock,
  parseVolts,
  rememberEvent,
  saveData,
  saveRound,
  saveUse,
  setRank,
  tidyRanks,
  toCsv,
} from './store.js';
import { addBackup, createSync } from './sync.js';
import * as tba from './tba.js';

const POLL_MS = 60_000; // Only while the event on screen is running today.
const CACHE_KEY = 'battery-bro.cache'; // the app's first name, kept so the saved schedule survives the rename

const state = {
  settings: loadSettings(),
  data: loadData() ?? seedData(),
  events: [], // the team's events from FIRST or TBA, oldest first
  event: null, // the event on screen
  matches: [], // our matches at that event, in playing order
  updatedAt: null, // when the schedule was last fetched
  error: null, // message from the last failed fetch
  source: null, // 'first', 'tba' or 'demo': where the schedule on screen came from
  firstError: null, // why FIRST was passed over when the backup answered
  saveFailed: false, // the browser refused to store the records
  loading: false,
};

let lastSignature = '';
let loadToken = 0;

const $ = (id) => document.getElementById(id);

/** Build a DOM element. Text always goes in as text, never as HTML. */
function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(attrs)) {
    if (value == null || value === false) continue;
    if (name === 'class') node.className = value;
    else if (name.startsWith('on')) node.addEventListener(name.slice(2), value);
    else node.setAttribute(name, value === true ? '' : value);
  }
  node.append(...children.flat().filter((child) => child != null && child !== false));
  return node;
}

const SVG = 'http://www.w3.org/2000/svg';

/** The best-battery star. Filled gold when `on`. */
function star(on) {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', '0 0 20 20');
  svg.setAttribute('class', on ? 'star is-on' : 'star');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(SVG, 'path');
  path.setAttribute('d', 'M10 1.8l2.5 5.2 5.7.8-4.1 4 1 5.7-5.1-2.7-5.1 2.7 1-5.7-4.1-4 5.7-.8z');
  svg.append(path);
  return svg;
}

// ---------- small helpers ----------

const apiKey = () => effectiveApiKey(state.settings, BUILT_IN_API_KEY);
const firstSignIn = () =>
  effectiveFirst(state.settings, BUILT_IN_FIRST_USERNAME, BUILT_IN_FIRST_KEY);
const hasSource = () => Boolean(firstSignIn() || apiKey());
const builtInFirst = Boolean(effectiveFirst(null, BUILT_IN_FIRST_USERNAME, BUILT_IN_FIRST_KEY));

/** Ask FIRST, falling back to The Blue Alliance. */
const ask = (askFirst, askTba) =>
  askWithBackup({ first: firstSignIn(), tbaKey: apiKey(), askFirst, askTba });

/** Events over several years; fails only if every year fails. */
async function eventsForYears(years, fetchYear) {
  const results = await Promise.allSettled(years.map(fetchYear));
  const loaded = results.filter((r) => r.status === 'fulfilled');
  if (!loaded.length) throw results[0].reason;
  return loaded.flatMap((r) => r.value);
}

const eventKey = () => state.event?.key ?? NO_EVENT.key;

/** The records that count across events: the demo's only count while the demo is on screen. */
const countedData = () => (isDemo(state.event) ? state.data : withoutDemo(state.data));

function clock(date, withSeconds = false) {
  return date.toLocaleTimeString('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    second: withSeconds ? '2-digit' : undefined,
    hour12: false,
  });
}

const nowClock = () => clock(new Date());

/** A moment as shown on screen, in 12-hour time. */
const shownClock = (date) => formatClock(clock(date));

/** "2026-11-08" -> "Sun 8 Nov" (with the year when it is not this year). */
function shortDate(text, { weekday = false } = {}) {
  const found = /^(\d{4})-(\d\d)-(\d\d)$/.exec(text ?? '');
  if (!found) return '';
  const date = new Date(Number(found[1]), Number(found[2]) - 1, Number(found[3]));
  return date.toLocaleDateString('en-GB', {
    weekday: weekday ? 'short' : undefined,
    day: 'numeric',
    month: 'short',
    year: date.getFullYear() === new Date().getFullYear() ? undefined : 'numeric',
  });
}

const weekdayOf = (text) => shortDate(text, { weekday: true }).split(' ')[0];

/** Whether the event on screen spans more than one day, so times need a weekday. */
const multiDay = () => Boolean(state.event?.start_date) && state.event.start_date !== state.event.end_date;

/** A record's time, with the weekday at events longer than a day, or the date when it is not an event day. */
function recordTime(record) {
  if (!record.time) return '';
  const time = formatClock(record.time);
  const { start_date: start, end_date: end } = state.event ?? {};
  if (!record.date || !start) return time;
  if (record.date < start || record.date > end) return `${shortDate(record.date)} ${time}`;
  return multiDay() ? `${weekdayOf(record.date)} ${time}` : time;
}

/** The date and time (saved 24-hour form) of a scheduled match, on this device's clock. */
function matchWhen(match) {
  if (!match?.time) return { date: '', time: '' };
  const date = new Date(match.time * 1000);
  return { date: localDate(date), time: clock(date) };
}

const volts = (value) => (value == null ? '' : formatVolts(value));

// ---------- saving, and sharing between devices ----------

// With a cloud address set (cloud-config.js), the records are shared between
// every device that opens the page. Without one they stay on this device.
const sync = CLOUD_URL
  ? createSync({
      cloud: createCloud(CLOUD_URL),
      storage: localStorage,
      seed: seedData(),
      onRemote: takeInShared,
      onStatus: () => renderStatus(),
    })
  : null;

/** Save the records on this device and, when sharing is on, send the changes. */
function persist() {
  if (sync) state.data = sync.commit(state.data);
  state.saveFailed = !saveData(state.data);
}

// Only a dialog or a half-typed box holds things up. An empty box that still
// has the cursor in it (the "new battery" box after adding one) does not.
const isTyping = () =>
  Boolean(document.querySelector('dialog[open]')) ||
  ($('app').contains(document.activeElement) &&
    document.activeElement.matches('input:not([type=checkbox], [type=radio]), textarea') &&
    document.activeElement.value !== '');

let sharedWaiting = false;

/**
 * Another device changed the records. Show the change, but not while
 * something is being typed here: it is shown as soon as that is finished.
 */
function takeInShared() {
  sharedWaiting = true;
  if (isTyping()) return;
  sharedWaiting = false;
  releaseDemoPractice(state.data);
  persist();
  fillEventSelect();
  render();
}

/** One line on where the records are, for the status line. */
function recordsNote() {
  if (!sync) return 'Records are saved on this device.';
  const { waiting, connected } = sync.status();
  if (!waiting && connected) return 'Records are shared with the crew’s other devices.';
  if (!waiting) return 'Records are saved on this device. Connecting to the shared records…';
  const changes = waiting === 1 ? '1 change' : `${waiting} changes`;
  return connected
    ? `Sharing ${changes} with the crew’s other devices…`
    : `No connection to the shared records. ${changes} saved on this device will be shared when it returns.`;
}

function download(filename, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const link = el('a', { href: url, download: filename });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// ---------- saved copy of the schedule for bad venue internet ----------

function readCache() {
  try {
    return JSON.parse(localStorage.getItem(CACHE_KEY) ?? 'null');
  } catch {
    return null;
  }
}

function writeCache() {
  try {
    const cache = readCache();
    const schedules = cache?.team === state.settings.team ? cache.schedules ?? {} : {};
    if (state.event && state.matches.length) {
      schedules[state.event.key] = {
        matches: state.matches,
        source: state.source,
        savedAt: state.updatedAt?.getTime() ?? null,
      };
    }
    localStorage.setItem(
      CACHE_KEY,
      JSON.stringify({ team: state.settings.team, events: state.events, schedules }),
    );
  } catch {
    // Storage full or blocked: the schedule simply will not be there offline.
  }
}

function useCachedSchedule() {
  const cache = readCache();
  const saved = cache?.team === state.settings.team ? cache.schedules?.[state.event?.key] : null;
  if (!saved || !Array.isArray(saved.matches)) return false;
  state.matches = saved.matches;
  state.source = saved.source ?? null;
  state.updatedAt = saved.savedAt ? new Date(saved.savedAt) : null;
  return true;
}

// ---------- loading ----------

/** Every real event that can be shown: the team's events plus any with records. */
function knownEvents() {
  const byKey = new Map(eventsWithRecords(state.data).map((e) => [e.key, e]));
  for (const event of state.events) byKey.set(event.key, event);
  byKey.delete(NO_EVENT.key);
  byKey.delete(DEMO_KEY); // offered separately, and never picked automatically
  return sortEvents([...byKey.values()]).reverse();
}

function chooseEvent() {
  const wanted = state.settings.eventKey;
  const known = knownEvents();
  if (wanted === DEMO_KEY) return demoEvent(localDate());
  if (wanted !== 'auto') {
    return known.find((e) => e.key === wanted) ?? { key: wanted, name: wanted, start_date: '', end_date: '' };
  }
  // With no schedule source, fall back to the newest event that has records.
  return pickEvent(state.events.length ? state.events : known, localDate());
}

async function loadEvents() {
  const { team } = state.settings;
  const year = new Date().getFullYear();
  const years = [year - 1, year, year + 1];
  try {
    const { value } = await ask(
      (signIn) => eventsForYears(years, (y) => first.fetchTeamEvents(team, y, signIn)),
      (key) => eventsForYears(years, (y) => tba.fetchTeamEvents(teamKey(team), y, key)),
    );
    state.events = sortEvents(value);
    state.error = null;
  } catch (error) {
    state.error = error.message;
    const cache = readCache();
    if (cache?.team === team && Array.isArray(cache.events)) state.events = cache.events;
  }
}

/** The demo event's schedule is made on this device; nothing is fetched. */
function showDemo() {
  const today = localDate();
  if (syncDemo(state.data, today)) persist();
  state.event = demoEvent(today);
  state.matches = teamMatches(demoMatches(state.settings.team, today), state.settings.team);
  state.source = 'demo';
  state.firstError = null;
  state.updatedAt = null;
  state.error = null;
  state.loading = false;
  render();
}

/** Fetch our matches at the event on screen. */
async function refresh() {
  const event = state.event;
  if (isDemo(event)) {
    showDemo();
    return;
  }
  if (!event || !hasSource()) {
    render();
    return;
  }
  const token = loadToken;
  const { team } = state.settings;
  try {
    const answer = await ask(
      (signIn) => first.fetchTeamEventMatches(team, event.key, signIn, event.timezone),
      (key) => tba.fetchTeamEventMatches(teamKey(team), event.key, key),
    );
    if (token !== loadToken) return; // settings changed while we waited
    state.matches = teamMatches(answer.value, team);
    state.source = answer.source;
    state.firstError = answer.firstError;
    state.updatedAt = new Date();
    state.error = null;
    writeCache();
  } catch (error) {
    if (token !== loadToken) return;
    state.error = error.message;
    if (!state.matches.length) useCachedSchedule();
  }
  render();
}

/** Work out the event and load its schedule. `keepEvents` skips asking for the event list again. */
async function loadAll({ keepEvents = false } = {}) {
  loadToken += 1;
  const token = loadToken;
  state.loading = hasSource();
  state.matches = [];
  state.updatedAt = null;
  state.error = null;
  state.source = null;
  state.firstError = null;
  state.event = chooseEvent();
  if (isDemo(state.event)) {
    fillEventSelect();
    showDemo();
    return;
  }
  if (state.event) useCachedSchedule();
  fillEventSelect();
  render();

  if (hasSource()) {
    if (!keepEvents || !state.events.length) {
      await loadEvents();
      if (token !== loadToken) return;
      const chosen = chooseEvent();
      if (chosen?.key !== state.event?.key) {
        state.matches = [];
        state.updatedAt = null;
      }
      state.event = chosen;
      if (state.event && !state.matches.length) useCachedSchedule();
      fillEventSelect();
    }
    if (rememberEvent(state.data, state.event)) persist();
    await refresh();
    if (token !== loadToken) return;
  }
  state.loading = false;
  render();
}

// ---------- header, status and event picker ----------

function renderHeader() {
  const team = state.settings.team;
  $('kicker').textContent = `FRC ${team} · Pit crew`;
  document.title = `Payday · FRC ${team}`;
  const event = state.event;
  let line = '';
  if (event) {
    line = event.name;
    if (event.start_date) {
      line += event.start_date === event.end_date
        ? ` · ${shortDate(event.start_date)}`
        : ` · ${shortDate(event.start_date)} to ${shortDate(event.end_date)}`;
    }
  }
  $('event-line').textContent = line;
}

function renderStatus() {
  const status = $('status');
  const problem = state.saveFailed
    ? 'This browser is not saving the records. Export a backup in Settings before closing the page.'
    : state.error;
  status.classList.toggle('is-problem', Boolean(problem));
  if (state.saveFailed) {
    status.textContent = problem;
  } else if (isDemo(state.event)) {
    status.textContent = 'Demo event · an example schedule and example records, for practice. Pick another event to leave it.';
  } else if (state.error) {
    const saved = state.updatedAt && state.matches.length
      ? ` Showing the schedule saved at ${shownClock(state.updatedAt)}.`
      : '';
    status.textContent = `${state.error}${saved}`;
  } else if (state.loading && !state.updatedAt) {
    status.textContent = 'Loading the match schedule…';
  } else if (state.updatedAt) {
    const from = state.source ? ` from ${SOURCE_NAMES[state.source]}` : '';
    const backup = state.firstError ? ` (backup in use. ${state.firstError})` : '';
    status.textContent = `Schedule${from} · updated ${shownClock(state.updatedAt)}${backup}`;
  } else if (!hasSource()) {
    status.textContent = 'No match schedule is connected.';
  } else {
    status.textContent = '';
  }
  if (!state.saveFailed) status.append(el('span', { class: 'records-note' }, recordsNote()));
}

function fillEventSelect() {
  const select = $('event');
  const wanted = state.settings.eventKey;
  const options = [el('option', { value: 'auto' }, 'Automatic (current or next)')];
  const known = knownEvents();
  for (const event of known) {
    const year = event.start_date.slice(0, 4) || event.key.slice(0, 4);
    options.push(el('option', { value: event.key }, `${year} ${event.name}`));
  }
  if (wanted !== 'auto' && wanted !== DEMO_KEY && !known.some((e) => e.key === wanted)) {
    options.push(el('option', { value: wanted }, wanted));
  }
  options.push(el('option', { value: DEMO_KEY }, demoEvent(localDate()).name));
  select.replaceChildren(...options);
  select.value = wanted;
}

function renderTabs() {
  for (const button of $('views').querySelectorAll('button')) {
    button.setAttribute('aria-pressed', String(button.dataset.view === state.settings.view));
  }
}

// ---------- shared pieces ----------

function notice(title, ...body) {
  return el('section', { class: 'notice' }, el('h2', {}, title), ...body);
}

function sectionHead(title, count, ...actions) {
  return el(
    'div',
    { class: 'section-head' },
    el('h2', {}, title, count != null && el('span', { class: 'count' }, ` · ${count}`)),
    ...actions,
  );
}

/**
 * The rank picker for one battery: unranked, or a place from 1 to the number
 * of ranked batteries. Picking a place moves the others to make room.
 */
function rankSelect(battery, attrs, unrankedLabel) {
  const places = rankedBatteries(state.data).length + (battery.rank == null ? 1 : 0);
  const option = (value, label) =>
    el('option', { value, selected: String(battery.rank ?? '') === value }, label);
  return el(
    'select',
    attrs,
    option('', unrankedLabel),
    Array.from({ length: places }, (_, index) => option(String(index + 1), String(index + 1))),
  );
}

/** A battery's name, with its rank and the star in front when it is tagged best. */
function batteryName(battery) {
  if (!battery) return el('span', { class: 'faint' }, 'Not logged');
  return el(
    'span',
    { class: 'name' },
    battery.rank != null && el('span', { class: 'rank-mark' }, el('span', { class: 'visually-hidden' }, 'Rank '), String(battery.rank)),
    battery.best && el('span', { class: 'best-mark' }, star(true), el('span', { class: 'visually-hidden' }, 'Best battery: ')),
    battery.name,
    !battery.active && el('span', { class: 'muted' }, ' (off roster)'),
  );
}

/** A grid cell with a label that only shows on phones, where there is no header row. */
function cell(className, label, ...content) {
  const hasContent = content.some((c) => c != null && c !== false && c !== '');
  return el(
    'span',
    { class: className },
    label && hasContent && el('span', { class: 'cell-label' }, label),
    ...content,
  );
}

const chip = (match) =>
  el('span', { class: `chip chip-${match.side}` }, `${match.side} ${match.station}`);

// ---------- Matches view ----------

/** One named line of a log's notes. It stays on one line; the whole text shows on hover and in the log itself. */
const noteLine = (tag, text) =>
  text && el('span', { class: 'note', title: text }, el('span', { class: 'note-tag' }, tag), el('span', { class: 'note-text' }, text));

/**
 * Every practice match, newest first. The list does not follow the event
 * picker: practice at the shop and practice matches at any event are all here.
 */
function practiceRows() {
  return countedData().uses
    .filter(isPractice)
    .map((use) => ({ id: use.matchId, label: use.label, match: null, date: use.date, time: use.time, use, practice: true }))
    .sort((a, b) => `${b.date} ${b.time}`.localeCompare(`${a.date} ${a.time}`));
}

/** Where a new practice match is filed: under the event on screen, or under no event while the demo is showing. */
const practiceKey = () => (isDemo(state.event) ? NO_EVENT.key : eventKey());

const eventNameOf = (key) => state.data.events[key]?.name ?? (key === NO_EVENT.key ? '' : key);

/** A practice match's time always carries its date, since the list runs across events. */
function practiceTime(record) {
  // A match named after its date and time already says when it was.
  if (record.label === `${shortDate(record.date)} ${formatClock(record.time)}`) return '';
  if (!record.time) return shortDate(record.date);
  return record.date ? `${shortDate(record.date)} ${formatClock(record.time)}` : formatClock(record.time);
}

/** The rows of the comp match log: scheduled matches first, then any logged by hand or left from a lost schedule. */
function logRows() {
  const key = eventKey();
  const scheduled = new Set(state.matches.map((m) => m.id));
  const rows = state.matches.map((match) => ({
    id: match.id,
    label: match.label,
    match,
    ...matchWhen(match),
    use: findUse(state.data, key, match.id),
  }));
  const extra = state.data.uses
    .filter((u) => u.eventKey === key && !scheduled.has(u.matchId) && !isPractice(u))
    .map((use) => ({ id: use.matchId, label: use.label, match: null, date: use.date, time: use.time, use }));
  const all = [...rows, ...extra];
  // Without a schedule the playing order is unknown, so go by the clock.
  if (extra.length) {
    all.sort((a, b) => `${a.date} ${a.time}`.localeCompare(`${b.date} ${b.time}`));
  }
  return all;
}

function upNext(match) {
  const use = findUse(state.data, eventKey(), match.id);
  const battery = use?.batteryId ? findBattery(state.data, use.batteryId) : null;
  const when = matchWhen(match);
  const partners = match.partners.length ? `With ${match.partners.join(' and ')}` : '';
  const open = () => openUseDialog({ id: match.id, label: match.label, match, ...when, use });
  return el(
    'section',
    { class: 'next', 'aria-label': 'Next match' },
    el('div', {}, el('p', { class: 'kicker' }, 'Up next'), el('p', { class: 'display-number' }, match.label)),
    el(
      'div',
      { class: 'next-detail' },
      el('p', { class: 'next-when' }, recordTime(when) || 'Time not posted', chip(match)),
      partners && el('p', { class: 'muted' }, partners),
      battery
        ? el('p', { class: 'next-battery' }, batteryName(battery), use.beak != null && ` · pre-match beak ${volts(use.beak)} V`)
        : el('p', { class: 'muted' }, 'No battery logged yet'),
    ),
    el(
      'button',
      { type: 'button', class: battery ? 'btn' : 'btn btn-primary', onclick: open },
      battery ? 'Edit log' : 'Log battery',
    ),
  );
}

function logRow(row, isNext) {
  const { use, match } = row;
  const battery = use?.batteryId ? findBattery(state.data, use.batteryId) : null;
  const open = () => openUseDialog(row);
  return el(
    'div',
    {
      class: `row is-tappable${isNext ? ' is-next' : ''}`,
      onclick: (event) => {
        if (!event.target.closest('button')) open();
      },
    },
    el('span', { class: 'c-match' }, el('button', { type: 'button', class: 'link-btn', onclick: open }, row.label)),
    el('span', { class: 'c-time' }, row.practice ? practiceTime(row) : recordTime(row)),
    el('span', { class: 'c-battery clip' }, use ? batteryName(battery) : el('span', { class: 'faint' }, match?.played ? 'Not logged' : 'Upcoming')),
    cell('c-beak num', 'Pre', volts(use?.beak)),
    cell('c-inbot num', 'In bot', volts(use?.inBot)),
    cell('c-end num', 'End', volts(use?.endBeak)),
    cell('c-out num', 'Out', formatClock(use?.outAt ?? '')),
    el(
      'span',
      { class: 'c-notes' },
      row.practice && use.eventKey !== eventKey() && noteLine('Event', eventNameOf(use.eventKey)),
      noteLine('Battery', use?.notes),
      noteLine('Robot', use?.robotNotes),
    ),
  );
}

function matchesView() {
  const rows = logRows();
  const upcoming = nextMatch(state.matches);
  const parts = [];

  if (upcoming) {
    parts.push(upNext(upcoming));
  } else if (!hasSource() && !rows.length) {
    parts.push(
      notice(
        'Connect the match schedule',
        el('p', {}, 'Add the free FIRST sign-in details and the team’s matches appear here, ready to log a battery against. Until then, matches can be added by hand.'),
        el('button', { type: 'button', class: 'btn btn-primary', onclick: openSettings }, 'Open settings'),
      ),
    );
  } else if (state.loading && !rows.length) {
    parts.push(el('p', { class: 'hint section-head' }, 'Loading the match schedule…'));
  } else if (!rows.length) {
    parts.push(
      notice(
        'No matches posted yet',
        el('p', {}, `${state.event?.name ?? 'This event'} has no schedule for team ${state.settings.team} yet. It appears here once FIRST posts it. Practice matches are logged on the Practice match tab.`),
      ),
    );
  }

  const addByHand = el('button', { type: 'button', class: 'btn', onclick: () => openUseDialog(null) }, 'Add a match by hand');
  parts.push(sectionHead('Comp match log', rows.length || null, addByHand));
  if (rows.length) {
    parts.push(logList(rows, upcoming?.id));
  } else {
    parts.push(el('p', { class: 'hint' }, 'Nothing logged at this event yet.'));
  }
  return parts;
}

const LOG_HINT =
  'Pre and End are the Battery Beak volts before and after the match. In bot is the volts shown in the robot. Out is when the battery came out of the robot.';

function logList(rows, nextId = null, practice = false) {
  return [
    el(
      'div',
      { class: practice ? 'list matches is-practice' : 'list matches' },
      el(
        'div',
        { class: 'list-head' },
        el('span', {}, 'Match'),
        el('span', {}, 'Time'),
        el('span', {}, 'Battery'),
        el('span', { class: 'num' }, 'Pre'),
        el('span', { class: 'num' }, 'In bot'),
        el('span', { class: 'num' }, 'End'),
        el('span', { class: 'num' }, 'Out'),
      ),
      rows.map((row) => logRow(row, row.id === nextId)),
    ),
    el('p', { class: 'hint', style: 'margin-top: 12px' }, LOG_HINT),
  ];
}

// ---------- Practice match view ----------

function practiceView() {
  const rows = practiceRows();
  const add = el(
    'button',
    { type: 'button', class: 'btn btn-primary', onclick: () => openUseDialog(null, { practice: true }) },
    'Add a practice match',
  );
  const parts = [sectionHead('Practice match log', rows.length || null, add)];
  if (rows.length) {
    parts.push(logList(rows, null, true));
    parts.push(el('p', { class: 'hint' }, 'This list is the same whichever event is picked.'));
  } else {
    parts.push(
      el('p', { class: 'hint' }, 'No practice matches logged yet. Add one for each practice match, at the shop or at an event: the battery, its voltages, and what happened to the robot.'),
    );
  }
  return parts;
}

// ---------- Test rounds (a section of Battery data) ----------

function testsSection() {
  const rounds = eventRounds(state.data, eventKey());
  const roster = activeRoster(state.data);
  const add = el(
    'button',
    { type: 'button', class: 'btn', disabled: !roster.length, onclick: () => openRoundDialog(null) },
    'New test round',
  );
  const parts = [sectionHead('Test rounds', rounds.length || null, add)];

  if (!roster.length) {
    parts.push(el('p', { class: 'hint' }, 'Add a battery above first.'));
    return parts;
  }
  if (!rounds.length) {
    parts.push(
      el('p', { class: 'hint' }, 'No tests at this event yet. A round is one pass over the batteries with the Battery Beak: the time, and the voltage of each battery checked.'),
    );
    return parts;
  }

  // Batteries on the roster, plus any off it that were tested here.
  const tested = new Set(rounds.flatMap((r) => r.readings.map((x) => x.batteryId)));
  const batteries = [...roster, ...offRoster(state.data).filter((b) => tested.has(b.id))];
  const notes = [];
  const body = batteries.map((battery) =>
    el(
      'tr',
      {},
      el('td', {}, batteryName(battery)),
      rounds.map((round) => {
        const reading = round.readings.find((x) => x.batteryId === battery.id);
        if (reading?.notes) notes.push({ round, battery, reading });
        return el(
          'td',
          {},
          reading?.volts != null ? volts(reading.volts) : el('span', { class: 'faint' }, '–'),
          reading?.notes && el('span', { class: 'note-mark', title: reading.notes }, '*'),
        );
      }),
    ),
  );
  notes.sort((a, b) => `${a.round.date} ${a.round.time}`.localeCompare(`${b.round.date} ${b.round.time}`));

  parts.push(
    el(
      'div',
      { class: 'table-wrap' },
      el(
        'table',
        { class: 'rounds' },
        el(
          'thead',
          {},
          el(
            'tr',
            {},
            el('th', { scope: 'col' }, 'Battery'),
            rounds.map((round) =>
              el(
                'th',
                { scope: 'col' },
                el('button', { type: 'button', class: 'link-btn', onclick: () => openRoundDialog(round), 'aria-label': `Edit the ${formatClock(round.time)} round` }, recordTime(round)),
              ),
            ),
          ),
        ),
        el('tbody', {}, body),
      ),
    ),
  );
  if (notes.length) {
    parts.push(
      el(
        'ul',
        { class: 'notes-list' },
        notes.map(({ round, battery, reading }) =>
          el('li', {}, '* ', el('b', {}, `${recordTime(round)} ${battery.name}`), ` · ${reading.notes}`),
        ),
      ),
    );
  }
  parts.push(el('p', { class: 'hint', style: 'margin-top: 12px' }, 'Volts on the Battery Beak. Press a time to change that round.'));
  return parts;
}

// ---------- Batteries view ----------

function lastReading(stats) {
  if (!stats.last) return '';
  const { last } = stats;
  const day = last.date && last.date !== localDate() ? ` ${shortDate(last.date)}` : '';
  return `${volts(last.volts)} V · ${formatClock(last.time)}${day}`;
}

function rosterRow(battery, scopeKey) {
  const stats = batteryStats(countedData(), battery.id, scopeKey);
  const open = () => openBatteryDialog(battery);
  return el(
    'div',
    {
      class: 'row is-tappable',
      onclick: (event) => {
        if (!event.target.closest('button, select')) open();
      },
    },
    el(
      'span',
      { class: 'c-star' },
      el(
        'button',
        {
          type: 'button',
          class: 'star-btn',
          'aria-pressed': String(battery.best),
          'aria-label': `Best battery: ${battery.name}`,
          title: battery.best ? 'Remove the best tag' : 'Tag as a best battery',
          onclick: () => {
            battery.best = !battery.best;
            persist();
            render();
          },
        },
        star(battery.best),
      ),
    ),
    el(
      'span',
      { class: 'c-rank' },
      battery.active &&
        rankSelect(
          battery,
          {
            class: battery.rank == null ? 'rank-pick is-unranked' : 'rank-pick',
            'aria-label': `Rank: ${battery.name}`,
            title: 'Rank this battery',
            onchange: (event) => {
              setRank(state.data, battery.id, event.target.value ? Number(event.target.value) : null);
              persist();
              render({ force: true });
            },
          },
          '–',
        ),
    ),
    el('span', { class: 'c-name clip' }, el('button', { type: 'button', class: 'link-btn', onclick: open }, battery.name)),
    cell('c-matches num', 'Matches', String(stats.matches)),
    cell('c-beak num', 'Pre', volts(stats.avgBeak)),
    cell('c-inbot num', 'In bot', volts(stats.avgInBot)),
    cell('c-end num', 'End', volts(stats.avgEndBeak)),
    cell('c-test num', 'Tests', volts(stats.avgTest)),
    el('span', { class: 'c-last clip' }, lastReading(stats)),
  );
}

function rosterList(batteries, scopeKey) {
  return el(
    'div',
    { class: 'list roster' },
    el(
      'div',
      { class: 'list-head' },
      el('span', {}, el('span', { class: 'visually-hidden' }, 'Best')),
      el('span', {}, 'Rank'),
      el('span', {}, 'Battery'),
      el('span', { class: 'num' }, 'Matches'),
      el('span', { class: 'num' }, 'Avg pre'),
      el('span', { class: 'num' }, 'Avg in bot'),
      el('span', { class: 'num' }, 'Avg end'),
      el('span', { class: 'num' }, 'Avg test'),
      el('span', {}, 'Latest reading'),
    ),
    batteries.map((battery) => rosterRow(battery, scopeKey)),
  );
}

function batteriesView() {
  const roster = activeRoster(state.data);
  const off = offRoster(state.data);
  const scope = state.settings.scope;
  const scopeKey = scope === 'all' ? null : eventKey();

  const input = el('input', {
    class: 'field',
    id: 'new-battery',
    type: 'text',
    maxlength: '40',
    autocomplete: 'off',
    placeholder: 'New battery name',
    'aria-label': 'New battery name',
  });
  const problem = el('p', { class: 'form-problem', role: 'alert', hidden: true });
  const addForm = el(
    'form',
    {
      class: 'add',
      onsubmit: (event) => {
        event.preventDefault();
        const result = addBattery(state.data, input.value, localDate());
        if (result.problem) {
          problem.textContent = result.problem;
          problem.hidden = false;
          input.focus();
          return;
        }
        persist();
        render({ force: true });
        $('new-battery')?.focus();
      },
    },
    input,
    el('button', { type: 'submit', class: 'btn btn-primary' }, 'Add battery'),
  );

  const scopeButton = (value, label) =>
    el(
      'button',
      {
        type: 'button',
        class: 'btn',
        'aria-pressed': String(scope === value),
        onclick: () => {
          state.settings.scope = value;
          saveSettings(state.settings);
          render();
        },
      },
      label,
    );
  const scopeSwitch = el(
    'div',
    { class: 'views is-small', role: 'group', 'aria-label': 'Numbers from' },
    scopeButton('event', 'This event'),
    scopeButton('all', 'All matches'),
  );

  const parts = [addForm, problem, sectionHead('Roster', roster.length || null, scopeSwitch)];
  if (roster.length) {
    parts.push(rosterList(roster, scopeKey));
    parts.push(
      el('p', { class: 'hint', style: 'margin-top: 12px' }, `${scope === 'all' ? 'All matches totals every practice and comp match at every event.' : 'This event totals the practice and comp matches at the event on screen.'} Pre and End are the Battery Beak before and after a match; averages are in volts. Press the star to tag a best battery, and pick a rank to put the batteries in order, 1 being the first pick. Press a name to rename it, take it off the roster, read its notes or see it event by event.`),
    );
  } else {
    parts.push(el('p', { class: 'hint' }, 'No batteries on the roster. Add the first one above.'));
  }
  if (off.length) {
    parts.push(sectionHead('Off the roster', off.length), rosterList(off, scopeKey));
  }
  parts.push(testsSection());
  return parts;
}

// ---------- drawing ----------

function render({ force = false } = {}) {
  renderHeader();
  renderStatus();
  renderTabs();

  // Skip the redraw when nothing changed, so a background refresh does not
  // wipe a half-typed battery name.
  const signature = JSON.stringify([
    state.settings.view,
    state.settings.scope,
    state.settings.team,
    state.event,
    state.matches,
    state.data,
    state.loading,
    hasSource(),
    localDate(),
  ]);
  if (!force && signature === lastSignature) return;
  lastSignature = signature;

  const view = state.settings.view;
  const parts = view === 'practice' ? practiceView() : view === 'batteries' ? batteriesView() : matchesView();
  $('app').replaceChildren(...parts.flat().filter(Boolean));
}

// ---------- dialogs: shared ----------

/** Show the shared dialog with a form in it. Returns the form. */
function openSheet({ title, meta, wide = false, body, onSave, onDelete, deleteLabel }) {
  const dialog = $('sheet');
  const problem = el('p', { class: 'form-problem', role: 'alert', hidden: true });
  const fail = (message, field) => {
    problem.textContent = message;
    problem.hidden = false;
    field?.focus();
  };
  const form = el(
    'form',
    {
      method: 'dialog',
      novalidate: true,
      onsubmit: (event) => {
        event.preventDefault();
        problem.hidden = true;
        if (onSave(fail) === false) return;
        persist();
        dialog.close();
        render();
      },
    },
    el('h2', { id: 'sheet-title' }, title),
    meta && el('p', { class: 'dialog-meta' }, meta.filter(Boolean).map((part) => (typeof part === 'string' ? el('span', {}, part) : part))),
    body,
    problem,
    el(
      'div',
      { class: 'dialog-actions' },
      el('button', { type: 'submit', class: 'btn btn-primary' }, 'Save'),
      el('button', { type: 'button', class: 'btn', onclick: () => dialog.close() }, 'Cancel'),
      onDelete && el('span', { class: 'spacer' }),
      onDelete && confirmButton(deleteLabel, () => {
        onDelete();
        persist();
        dialog.close();
        render();
      }),
    ),
  );
  dialog.classList.toggle('is-wide', wide);
  dialog.replaceChildren(form);
  if (typeof dialog.showModal === 'function') dialog.showModal();
  else dialog.setAttribute('open', '');
  return form;
}

/** A delete button that asks once more before it acts. */
function confirmButton(label, action) {
  let armed = false;
  const button = el('button', { type: 'button', class: 'btn btn-danger' }, label);
  button.addEventListener('click', () => {
    if (armed) {
      action();
      return;
    }
    armed = true;
    button.textContent = 'Press again to confirm';
  });
  button.addEventListener('blur', () => {
    armed = false;
    button.textContent = label;
  });
  return button;
}

function field(id, label, attrs = {}) {
  const input = el('input', { id, type: 'text', autocomplete: 'off', ...attrs });
  return { input, block: el('div', {}, el('label', { for: id }, label), input) };
}

/** A notes box that starts one line tall and grows with what is typed, so an empty one takes little room. */
function growingText(attrs, value) {
  const box = el('textarea', { rows: '1', class: 'is-growing', ...attrs }, value ?? '');
  box.addEventListener('input', () => {
    box.style.height = 'auto';
    box.style.height = `${box.scrollHeight + 2}px`;
  });
  return box;
}

const voltField = (id, label, value) =>
  field(id, label, { inputmode: 'decimal', placeholder: '13.2', value: value == null ? '' : formatVolts(value) });

function timeField(id, label, value) {
  const made = field(id, label, { placeholder: '2:05 PM', value: formatClock(value ?? '') });
  const now = el('button', { type: 'button', class: 'btn', onclick: () => { made.input.value = formatClock(nowClock()); } }, 'Now');
  return { input: made.input, block: el('div', { class: 'with-btn' }, made.block, now) };
}

/** Read a voltage box; reports a problem and returns undefined when it is not a voltage. */
function readVolts(input, fail, what) {
  const value = parseVolts(input.value);
  if (Number.isNaN(value)) {
    fail(`${what} should be a voltage such as 13.2.`, input);
    return undefined;
  }
  return value;
}

function readClock(input, fail, what) {
  const value = parseClock(input.value);
  if (Number.isNaN(value)) {
    fail(`${what} should be a time such as 2:05 PM.`, input);
    return undefined;
  }
  return value;
}

// ---------- dialog: one match's battery ----------

/**
 * `row` is a line of a match log, or null to add a match by hand: a practice
 * match with `practice`, otherwise a comp match the schedule does not have.
 */
function openUseDialog(row, { practice = false } = {}) {
  // A log that exists stays with the event it was made at.
  const key = row?.use?.eventKey ?? (practice ? practiceKey() : eventKey());
  const byHand = !row;
  const use = row?.use ?? null;
  const roster = activeRoster(state.data);
  // Keep the logged battery selectable even after it leaves the roster.
  const logged = use?.batteryId ? findBattery(state.data, use.batteryId) : null;
  const options = logged && !logged.active ? [...roster, logged] : roster;

  // A new practice match is named after the moment it is added; the name can be typed over.
  const label = field('use-label', practice ? 'Practice match' : 'Match', {
    placeholder: practice ? 'P2' : 'Q14',
    maxlength: '20',
    value: byHand && practice ? `${shortDate(localDate())} ${formatClock(nowClock())}` : '',
  });
  const beak = voltField('use-beak', 'Pre-match beak', use?.beak);
  const inBot = voltField('use-inbot', 'In bot', use?.inBot);
  const endBeak = voltField('use-end', 'End-match beak', use?.endBeak);
  endBeak.input.placeholder = '12.4';
  inBot.input.placeholder = '12.8';
  const out = timeField('use-out', 'Out of bot at', use?.outAt);
  const notes = growingText({ id: 'use-notes' }, use?.notes);
  const robotNotes = growingText(
    { id: 'use-robot-notes', placeholder: 'What happened, and what changed since the last match' },
    use?.robotNotes,
  );
  // Two columns, read down the left one and then the right one, so the whole roster shows at once.
  const perColumn = Math.ceil(options.length / 2);

  const choices = el(
    'fieldset',
    {},
    el('legend', {}, 'Battery'),
    options.length
      ? el(
          'div',
          { class: 'choices', style: `--per-column: ${perColumn}` },
          options.map((battery, index) =>
            el(
              'label',
              { class: `choice${index >= perColumn ? ' is-right' : ''}${index % perColumn ? '' : ' is-top'}` },
              el('input', { type: 'radio', name: 'battery', value: battery.id, checked: battery.id === use?.batteryId }),
              battery.rank != null
                ? el('span', { class: 'choice-rank' }, el('span', { class: 'visually-hidden' }, 'Rank '), String(battery.rank))
                : el('span', { class: 'choice-rank faint' }, el('span', { class: 'visually-hidden' }, 'Not ranked'), el('span', { 'aria-hidden': 'true' }, '–')),
              el(
                'span',
                { class: 'clip' },
                battery.best && el('span', { class: 'best-mark' }, star(true), el('span', { class: 'visually-hidden' }, 'Best battery: ')),
                battery.name,
                !battery.active && el('span', { class: 'muted' }, ' (off roster)'),
              ),
            ),
          ),
        )
      : el('p', { class: 'hint' }, 'The roster is empty. Add a battery on the Battery data tab first.'),
  );

  const meta = row?.match
    ? [recordTime(row), chip(row.match), row.match.played ? 'Played' : 'Not played yet']
    : row?.practice ? [practiceTime(row), eventNameOf(key)]
    : row?.time ? [recordTime(row)] : null;

  const form = openSheet({
    title: byHand ? (practice ? 'Add a practice match' : 'Add a match') : `${row.label} battery`,
    meta,
    wide: true,
    body: [
      byHand && label.block,
      choices,
      el('div', { class: 'readings' }, beak.block, inBot.block, endBeak.block, out.block),
      el('label', { for: 'use-notes' }, 'Notes on battery'),
      notes,
      el('label', { for: 'use-robot-notes' }, 'Notes on robot'),
      robotNotes,
    ],
    onSave: (fail) => {
      const name = label.input.value.trim();
      if (byHand && !name) return fail(`Give the match a name, such as ${practice ? 'P2' : 'Q14'}.`, label.input), false;
      const beakValue = readVolts(beak.input, fail, 'Pre-match beak voltage');
      if (beakValue === undefined) return false;
      const inBotValue = readVolts(inBot.input, fail, 'In bot voltage');
      if (inBotValue === undefined) return false;
      const endValue = readVolts(endBeak.input, fail, 'End-match beak voltage');
      if (endValue === undefined) return false;
      const outAt = readClock(out.input, fail, 'Out of bot');
      if (outAt === undefined) return false;
      const batteryId = form.querySelector('input[name="battery"]:checked')?.value ?? null;
      if (byHand && !batteryId) return fail('Choose the battery that went in.'), false;
      saveUse(state.data, {
        eventKey: key,
        matchId: byHand ? `${practice ? 'x' : 'c'}-${newId()}` : row.id,
        label: byHand ? name : row.label,
        // A match's own start time when known; otherwise when it was logged.
        date: row?.date || use?.date || localDate(),
        time: row?.time || use?.time || nowClock(),
        batteryId,
        beak: beakValue,
        inBot: inBotValue,
        endBeak: endValue,
        outAt: outAt ?? '',
        notes: notes.value,
        robotNotes: robotNotes.value,
      });
      if (key === eventKey() && rememberEvent(state.data, state.event)) persist();
      return true;
    },
    onDelete: use ? () => deleteUse(state.data, key, use.matchId) : null,
    deleteLabel: 'Clear this log',
  });
  for (const box of [notes, robotNotes]) box.dispatchEvent(new Event('input'));
  if (byHand) {
    label.input.focus();
    label.input.select();
  }
}

// ---------- dialog: a test round ----------

function openRoundDialog(round) {
  const key = eventKey();
  const roster = activeRoster(state.data);
  const inRound = new Set(round?.readings.map((x) => x.batteryId) ?? []);
  const extra = offRoster(state.data).filter((b) => inRound.has(b.id));
  const time = timeField('round-time', 'Time checked', round?.time ?? nowClock());

  const rows = [...roster, ...extra].map((battery, index) => {
    const reading = round?.readings.find((x) => x.batteryId === battery.id);
    const voltsInput = el('input', {
      type: 'text',
      inputmode: 'decimal',
      autocomplete: 'off',
      placeholder: '13.2',
      'aria-label': `${battery.name} voltage`,
      value: reading?.volts != null ? formatVolts(reading.volts) : '',
    });
    const noteInput = el('input', {
      type: 'text',
      autocomplete: 'off',
      placeholder: 'Note',
      maxlength: '80',
      'aria-label': `${battery.name} note`,
      value: reading?.notes ?? '',
    });
    return {
      battery,
      voltsInput,
      noteInput,
      node: el(
        'div',
        { class: 'round-row', 'data-index': String(index) },
        el('span', { class: 'clip' }, batteryName(battery)),
        voltsInput,
        el('span', { class: 'c-note' }, noteInput),
      ),
    };
  });

  openSheet({
    title: round ? 'Edit test round' : 'New test round',
    meta: [state.event?.name ?? NO_EVENT.name, round?.date ? shortDate(round.date, { weekday: true }) : shortDate(localDate(), { weekday: true })],
    wide: true,
    body: [
      time.block,
      el(
        'div',
        { class: 'round-rows' },
        el('div', { class: 'round-row round-head' }, el('span', {}, 'Battery'), el('span', {}, 'Volts'), el('span', { class: 'c-note' }, 'Note')),
        rows.map((r) => r.node),
      ),
      el('p', { class: 'hint', style: 'margin-top: 8px' }, 'Leave a battery empty if it was not checked.'),
    ],
    onSave: (fail) => {
      const at = readClock(time.input, fail, 'Time checked');
      if (at === undefined) return false;
      if (at === null) return fail('Enter the time the batteries were checked.', time.input), false;
      const readings = [];
      for (const r of rows) {
        const value = readVolts(r.voltsInput, fail, r.battery.name);
        if (value === undefined) return false;
        readings.push({ batteryId: r.battery.id, volts: value, notes: r.noteInput.value });
      }
      if (!readings.some((x) => x.volts != null || x.notes.trim())) {
        return fail('Enter at least one voltage.', rows[0]?.voltsInput), false;
      }
      saveRound(state.data, {
        id: round?.id,
        eventKey: key,
        date: round?.date ?? localDate(),
        time: at,
        readings,
      });
      rememberEvent(state.data, state.event);
      return true;
    },
    onDelete: round ? () => deleteRound(state.data, round.id) : null,
    deleteLabel: 'Delete this round',
  });
  if (!round) rows[0]?.voltsInput.focus();
}

// ---------- dialog: one battery ----------

function openBatteryDialog(battery) {
  const name = field('battery-name', 'Name', { value: battery.name, maxlength: '40' });
  const best = el('input', { type: 'checkbox', id: 'battery-best', checked: battery.best });
  const active = el('input', { type: 'checkbox', id: 'battery-active', checked: battery.active });
  const rank = battery.active ? rankSelect(battery, { id: 'battery-rank', class: 'field' }, 'Not ranked') : null;
  const history = batteryByEvent(countedData(), battery.id);
  const written = batteryNotes(countedData(), battery.id);
  const records = historyCount(state.data, battery.id);

  openSheet({
    title: battery.name,
    meta: battery.addedAt ? [`Added ${shortDate(battery.addedAt)}`] : null,
    wide: true,
    body: [
      name.block,
      el('label', { class: 'check', for: 'battery-best', style: 'margin-top: 12px' }, best, el('span', {}, 'Best battery', el('span', { class: 'muted' }, ' · shown with a gold star'))),
      rank &&
        el(
          'div',
          { class: 'rank-field' },
          el('label', { for: 'battery-rank' }, 'Rank'),
          rank,
          el('p', { class: 'hint' }, '1 is the first pick. The other batteries move to make room.'),
        ),
      el('label', { class: 'check', for: 'battery-active', style: 'margin-top: 0' }, active, el('span', {}, 'On the roster', el('span', { class: 'muted' }, ' · untick to retire it and keep its records'))),
      el(
        'div',
        { class: 'dialog-section' },
        el('h3', {}, 'Event by event'),
        history.length
          ? el(
              'div',
              { class: 'table-wrap' },
              el(
                'table',
                {},
                el('thead', {}, el('tr', {},
                  el('th', { scope: 'col' }, 'Event'),
                  el('th', { scope: 'col', class: 'num' }, 'Matches'),
                  el('th', { scope: 'col', class: 'num' }, 'Avg pre'),
                  el('th', { scope: 'col', class: 'num' }, 'Avg in bot'),
                  el('th', { scope: 'col', class: 'num' }, 'Avg end'),
                  el('th', { scope: 'col', class: 'num' }, 'Avg test'))),
                el('tbody', {}, history.map(({ event, stats }) =>
                  el('tr', {},
                    el('td', {}, event.name, event.start_date && el('span', { class: 'muted' }, ` · ${shortDate(event.start_date)}`)),
                    el('td', { class: 'num' }, String(stats.matches)),
                    el('td', { class: 'num' }, volts(stats.avgBeak)),
                    el('td', { class: 'num' }, volts(stats.avgInBot)),
                    el('td', { class: 'num' }, volts(stats.avgEndBeak)),
                    el('td', { class: 'num' }, volts(stats.avgTest))))),
              ),
            )
          : el('p', { class: 'hint' }, 'No records yet.'),
      ),
      el(
        'div',
        { class: 'dialog-section' },
        el('h3', {}, 'Notes on this battery', written.length ? el('span', { class: 'count' }, ` · ${written.length}`) : null),
        written.length
          ? el(
              'ul',
              { class: 'notes-list battery-notes' },
              written.map((note) =>
                el(
                  'li',
                  {},
                  el('span', { class: 'muted' }, [note.label, !note.label.startsWith(shortDate(note.date)) && shortDate(note.date), eventNameOf(note.eventKey)].filter(Boolean).join(' · ')),
                  el('span', { class: 'note-body' }, note.notes),
                ),
              ),
            )
          : el('p', { class: 'hint' }, 'Nothing written yet. Notes on battery from the match logs and notes from test rounds show here.'),
      ),
    ],
    onSave: (fail) => {
      const problem = nameProblem(state.data, name.input.value, battery.id);
      if (problem) return fail(problem, name.input), false;
      battery.name = name.input.value.trim();
      battery.best = best.checked;
      battery.active = active.checked;
      if (rank) setRank(state.data, battery.id, rank.value ? Number(rank.value) : null);
      tidyRanks(state.data);
      return true;
    },
    onDelete: () => deleteBattery(state.data, battery.id),
    deleteLabel: records ? `Delete it and its ${records} ${records === 1 ? 'record' : 'records'}` : 'Delete battery',
  });
}

// ---------- settings dialog ----------

function openSettings() {
  $('first-username').value = state.settings.firstUsername;
  $('first-key').value = state.settings.firstKey;
  $('first-hint').hidden = builtInFirst;
  $('first-built-in').hidden = !builtInFirst;
  $('api-key').value = state.settings.apiKey;
  $('api-key-hint').hidden = Boolean(BUILT_IN_API_KEY);
  $('api-key-built-in').hidden = !BUILT_IN_API_KEY;
  $('team').value = state.settings.team;
  $('share-link').hidden = true;
  $('copy-result').textContent = '';
  $('backup-result').textContent = '';
  $('import-confirm').hidden = true;
  const dialog = $('settings');
  if (typeof dialog.showModal === 'function') dialog.showModal();
  else dialog.setAttribute('open', '');
}

const typedSignIn = () => ({
  firstUsername: $('first-username').value.trim(),
  firstKey: $('first-key').value.trim(),
  apiKey: $('api-key').value.trim(),
});

function onSettingsSubmit(event) {
  event.preventDefault();
  const team = cleanTeam($('team').value);
  const teamChanged = team !== state.settings.team;
  state.settings = {
    ...state.settings,
    ...typedSignIn(),
    team,
    eventKey: teamChanged ? 'auto' : state.settings.eventKey,
  };
  saveSettings(state.settings);
  if (teamChanged) state.events = [];
  $('settings').close();
  loadAll();
}

async function copyShareLink() {
  const base = `${location.origin}${location.pathname}`;
  const link = buildShareLink(base, { ...state.settings, ...typedSignIn(), team: cleanTeam($('team').value) });
  const fieldNode = $('share-link');
  fieldNode.value = link;
  fieldNode.hidden = false;
  try {
    await navigator.clipboard.writeText(link);
    $('copy-result').textContent = 'Link copied.';
  } catch {
    fieldNode.select();
    $('copy-result').textContent = 'Copy the link above.';
  }
}

let pendingImport = null;

async function onImportFile(event) {
  const file = event.target.files?.[0];
  event.target.value = '';
  if (!file) return;
  const result = importJson(await file.text());
  if (result.problem) {
    $('backup-result').textContent = result.problem;
    return;
  }
  pendingImport = result.data;
  const { batteries, uses, rounds } = pendingImport;
  $('import-summary').textContent =
    `The backup holds ${batteries.length} batteries, ${uses.length} match logs and ${rounds.length} test rounds. ${
      sync
        ? 'Importing adds them to the shared records on every device. Where a record is in both, the backup’s version is used. Nothing is deleted.'
        : 'Importing replaces every record on this device.'
    }`;
  $('import-replace').textContent = sync ? 'Add the backup’s records' : 'Replace the records';
  $('import-confirm').hidden = false;
  $('backup-result').textContent = '';
}

function finishImport(replace) {
  $('import-confirm').hidden = true;
  if (replace && pendingImport) {
    state.data = sync ? addBackup(state.data, pendingImport) : pendingImport;
    syncDemo(state.data, localDate());
    releaseDemoPractice(state.data);
    persist();
    fillEventSelect();
    render();
    $('backup-result').textContent = 'Backup imported.';
  }
  pendingImport = null;
}

// ---------- keeping the page up to date ----------

const UPDATE_KEY = 'payday.updated-for';

/**
 * Ask whether a newer version of the page has been published and, if so,
 * load it. It waits while something is being typed, and tries only once for
 * each version, so a browser that keeps serving its old copy cannot loop.
 */
async function checkForUpdate() {
  if (!BUILD || document.visibilityState !== 'visible' || isTyping()) return;
  try {
    const response = await fetch(`version.json?t=${Date.now()}`, { cache: 'no-store' });
    const latest = response.ok ? (await response.json())?.v : null;
    if (!latest || latest === BUILD || isTyping()) return;
    if (sessionStorage.getItem(UPDATE_KEY) === latest) return;
    sessionStorage.setItem(UPDATE_KEY, latest);
    location.reload();
  } catch {
    // Offline, or storage blocked: carry on with the version that is open.
  }
}

// ---------- start ----------

function refreshIfLive() {
  const event = state.event;
  const today = localDate();
  const live = event?.start_date && event.start_date <= today && today <= event.end_date;
  if (isDemo(event)) {
    if (event.start_date !== today) showDemo(); // the calendar rolled over
    return;
  }
  if (document.visibilityState === 'visible' && live && hasSource() && !state.loading) refresh();
}

function start() {
  // A set-up link carries settings after the "#". Save them, then clean the address bar.
  const fromLink = parseHash(location.hash);
  if (Object.keys(fromLink).length) {
    state.settings = { ...state.settings, ...fromLink };
    saveSettings(state.settings);
    history.replaceState(null, '', location.pathname + location.search);
  }
  // Keep the first-run records, so they are still there after a reload.
  // With sharing on, this also notes anything not yet sent.
  const demoMoved = syncDemo(state.data, localDate());
  const released = releaseDemoPractice(state.data);
  if (demoMoved || released || !loadData() || sync) persist();

  $('open-settings').addEventListener('click', openSettings);
  $('cancel-settings').addEventListener('click', () => $('settings').close());
  $('settings-form').addEventListener('submit', onSettingsSubmit);
  $('copy-link').addEventListener('click', copyShareLink);
  $('export-json').addEventListener('click', () => {
    download(`payday-backup-${localDate()}.json`, exportJson(state.data), 'application/json');
    $('backup-result').textContent = 'Backup saved to this device’s downloads.';
  });
  $('export-csv').addEventListener('click', () => {
    download(`payday-${localDate()}.csv`, toCsv(withoutDemo(state.data)), 'text/csv');
    $('backup-result').textContent = 'Spreadsheet saved to this device’s downloads.';
  });
  $('import-json').addEventListener('click', () => $('import-file').click());
  $('import-file').addEventListener('change', onImportFile);
  $('import-replace').addEventListener('click', () => finishImport(true));
  $('import-cancel').addEventListener('click', () => finishImport(false));

  $('event').addEventListener('change', (event) => {
    state.settings.eventKey = event.target.value;
    saveSettings(state.settings);
    loadAll({ keepEvents: true });
  });
  for (const button of $('views').querySelectorAll('button')) {
    button.addEventListener('click', () => {
      state.settings.view = button.dataset.view;
      saveSettings(state.settings);
      render();
    });
  }

  if (sync) {
    $('backup-hint').textContent =
      'Battery records are shared between every device that opens this page, and each device keeps its own copy. A backup is an extra copy in a file.';
    $('footer-records').textContent = 'Battery records are shared between the crew’s devices.';
    // Show what other devices changed once nothing is being typed here.
    const showWaiting = () => setTimeout(() => sharedWaiting && takeInShared(), 0);
    $('sheet').addEventListener('close', showWaiting);
    $('settings').addEventListener('close', showWaiting);
    $('app').addEventListener('focusout', showWaiting);
    // Listen only while the page is on screen; catch up when it comes back.
    const follow = () => (document.visibilityState === 'visible' ? sync.connect() : sync.disconnect());
    document.addEventListener('visibilitychange', follow);
    window.addEventListener('online', () => sync.retry());
    follow();
  }

  loadAll();
  setInterval(refreshIfLive, POLL_MS);
  document.addEventListener('visibilitychange', refreshIfLive);

  checkForUpdate();
  setInterval(checkForUpdate, 5 * POLL_MS);
  document.addEventListener('visibilitychange', checkForUpdate);
}

start();
