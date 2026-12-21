// Talks to the shared copy of the records, a Firebase Realtime Database, over
// its web (REST) interface: https://firebase.google.com/docs/reference/rest/database
// Plain web requests are enough, so the page needs no Firebase software.
//
// Everything lives under /v1 in the database, in the shape described at the
// top of sync.js.

const RECONNECT_MS = 15_000;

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
     * connected. Returns a function that stops listening.
     */
    listen(onFeed, onUp) {
      let source = null;
      let timer = null;
      let stopped = false;

      const open = () => {
        if (stopped || !EventSource) return;
        source = new EventSource(endpoint);
        source.onopen = () => onUp(true);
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
        timers.clearTimeout(timer);
        source?.close();
      };
    },
  };
}
