// Settings live in the browser's localStorage, so each device remembers its own.

export const DEFAULT_TEAM = '5687';

// Named after the app's first name, Battery Bro, so that saved settings survive the rename.
const STORAGE_KEY = 'battery-bro.settings';

export const DEFAULT_SETTINGS = Object.freeze({
  firstUsername: '', // FIRST API sign-in (main data source)
  firstKey: '',
  apiKey: '', // The Blue Alliance key (backup data source)
  team: DEFAULT_TEAM,
  // 'demo' (the demo event, shown until another is picked), 'auto', or an
  // event key such as '2027mepin'
  eventKey: 'demo',
  view: 'matches', // 'practice' | 'matches' (comp matches) | 'batteries' (battery data)
  scope: 'event', // battery statistics: 'event' | 'all'
});

const VIEWS = ['practice', 'matches', 'batteries'];

export function cleanTeam(value) {
  const digits = String(value ?? '').replace(/\D/g, '');
  return digits || DEFAULT_TEAM;
}

/** The key to use: one saved on this device wins, otherwise the one built into the page. */
export function effectiveApiKey(settings, builtInKey = '') {
  return settings?.apiKey?.trim() || String(builtInKey ?? '').trim();
}

/**
 * FIRST sign-in to use, as { username, key }, or null if there is none.
 * A username and key saved on this device win over the pair built into the page.
 */
export function effectiveFirst(settings, builtInUsername = '', builtInKey = '') {
  const pairs = [
    [settings?.firstUsername, settings?.firstKey],
    [builtInUsername, builtInKey],
  ];
  for (const pair of pairs) {
    const [username, key] = pair.map((v) => String(v ?? '').trim());
    if (username && key) return { username, key };
  }
  return null;
}

export function loadSettings(storage = globalThis.localStorage) {
  try {
    const saved = JSON.parse(storage.getItem(STORAGE_KEY) ?? '{}');
    const settings = { ...DEFAULT_SETTINGS, ...saved };
    // Test rounds had a tab of their own before they moved into Battery data.
    if (!VIEWS.includes(settings.view)) settings.view = settings.view === 'tests' ? 'batteries' : DEFAULT_SETTINGS.view;
    return settings;
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(settings, storage = globalThis.localStorage) {
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Storage can be blocked (private browsing); the app still works for this visit.
  }
}

/**
 * Read settings handed over in the link, e.g. "#user=me&fkey=abc&key=def&team=5687&event=2027mepin".
 * They sit after the "#", which browsers never send to the web server.
 */
export function parseHash(hash) {
  const params = new URLSearchParams(String(hash ?? '').replace(/^#/, ''));
  const out = {};
  const firstUsername = params.get('user')?.trim();
  const firstKey = params.get('fkey')?.trim();
  if (firstUsername && firstKey) Object.assign(out, { firstUsername, firstKey });
  const key = params.get('key')?.trim();
  if (key) out.apiKey = key;
  if (params.get('team')) out.team = cleanTeam(params.get('team'));
  const event = params.get('event')?.trim().toLowerCase();
  if (event && /^(auto|demo|\d{4}[a-z0-9]+)$/.test(event)) out.eventKey = event;
  return out;
}

/** A link that sets up another pit crew device's device in one tap. */
export function buildShareLink(baseUrl, settings) {
  const params = new URLSearchParams();
  if (settings.firstUsername && settings.firstKey) {
    params.set('user', settings.firstUsername);
    params.set('fkey', settings.firstKey);
  }
  if (settings.apiKey) params.set('key', settings.apiKey);
  if (settings.team !== DEFAULT_TEAM) params.set('team', settings.team);
  if (settings.eventKey !== DEFAULT_SETTINGS.eventKey) params.set('event', settings.eventKey);
  const hash = params.toString();
  return hash ? `${baseUrl}#${hash}` : baseUrl;
}
