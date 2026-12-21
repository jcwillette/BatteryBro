// Talks to the shared copy of the records, a Firebase Realtime Database, over
// its web (REST) interface: https://firebase.google.com/docs/reference/rest/database
// Plain web requests are enough, so the page needs no Firebase software.
//
// Everything lives under /v1 in the database, in the shape described at the
// top of sync.js.

const RECONNECT_MS = 15_000;
// The database sends something at least every 30 seconds. Longer silence
// means the feed has stalled, which some networks cause without closing it.
const QUIET_MS = 75_000;

export function createCloud(url, { fetch = globalThis.fetch, EventSource = globalThis.EventSource, timers = globalThis } = {}) {
  const endpoint = `${String(url).trim().replace(/\/+$/, '')}/v1.json`;

  async function request(options) {
    const response = await fetch(endpoint, options);
    if (!response.ok) {
      throw Object.assign(new Error(`The shared records answered ${response.status}.`), { status: response.status });
    }
    return response.json();
  }

  return {
    /** Save records, given as { 'uses/abc': { t, v }, ... }. All are saved, or none. */
    push: (records) => request({ method: 'PATCH', body: JSON.stringify(records) }),

    /** Every record in the cloud, as { 'uses/abc': { t, v }, ... }. */
    async fetchAll() {
      const all = (await request({ cache: 'no-store' })) ?? {};
      const records = {};
      for (const [kind, group] of Object.entries(all)) {
        for (const [key, record] of Object.entries(group && typeof group === 'object' ? group : {})) {
          records[`${kind}/${key}`] = record;
        }
      }
      return records;
    },

    /**
     * Follow changes as they happen. `onFeed(kind, message)` gets each
     * 'put' or 'patch' message; `onUp(true|false)` says whether the feed is
     * connected. `onQuiet()` is called when the feed has stalled and is being
     * restarted. Returns a function that stops listening.
     */
    listen(onFeed, onUp, onQuiet = () => {}) {
      let source = null;
      let timer = null;
      let stopped = false;
      let heardAt = Date.now();
      const heard = () => {
        heardAt = Date.now();
      };
      const watch = timers.setInterval(() => {
        if (Date.now() - heardAt < QUIET_MS) return;
        heard();
        onUp(false);
        onQuiet();
        timers.clearTimeout(timer);
        source?.close();
        open();
      }, QUIET_MS / 3);

      const open = () => {
        if (stopped || !EventSource) return;
        source = new EventSource(endpoint);
        source.onopen = () => {
          heard();
          onUp(true);
        };
        source.addEventListener('keep-alive', heard);
        source.onerror = () => {
          onUp(false);
          // The browser reconnects by itself unless it gave up (state 2).
          if (source.readyState === 2) again();
        };
        for (const kind of ['put', 'patch']) {
          source.addEventListener(kind, (event) => {
            let message;
            try {
              message = JSON.parse(event.data);
            } catch {
              return;
            }
            heard();
            onUp(true);
            onFeed(kind, message);
          });
        }
        // The database ended the feed (for example its rules changed).
        for (const kind of ['cancel', 'auth_revoked']) {
          source.addEventListener(kind, () => {
            onUp(false);
            again();
          });
        }
      };

      const again = () => {
        source?.close();
        timers.clearTimeout(timer);
        timer = timers.setTimeout(open, RECONNECT_MS);
      };

      open();
      return () => {
        stopped = true;
        timers.clearInterval(watch);
        timers.clearTimeout(timer);
        source?.close();
      };
    },
  };
}
