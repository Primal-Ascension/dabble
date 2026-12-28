/**
 * The page side of installing and updating (SPEC 8.8). It registers the service worker, looks for a
 * new version whenever the app comes back into view, and gives the shell `ctx.update`. It knows
 * nothing of the shell but the `flush` it is handed.
 *
 * Where there can be no service worker it does nothing, says why in `reason`, and never throws: the
 * app runs the same there, only not offline.
 */

/** How long `apply` waits for the new version to take over before it gives up. */
const APPLY_TIMEOUT_MS = 10000;

/**
 * @typedef {Object} Update
 * @property {boolean} ready a new version is stored and waiting
 * @property {'insecure'|'unsupported'|'off'|'failed'|null} reason why there is no service worker:
 *   the page is not on https; the browser has none (Lockdown Mode, some private tabs); the caller
 *   switched it off; the browser refused it or its files did not load. Null when nothing is wrong
 * @property {() => Promise<void>} apply saves, switches to the new version and reloads the page.
 *   Does nothing when none is ready. Rejects, with the old version still running, when saving fails
 *   or the new version does not answer; it may then be called again
 * @property {() => Promise<boolean>} offline asks the worker in charge of this page whether every file of
 *   the app is stored on the iPad now; nothing else is a reason to say that the app works without the
 *   internet. It fetches first what is missing, so the answer can take a while. False when there is no
 *   worker in charge or it is replaced meanwhile. Never rejects
 * @property {(fn: () => void) => (() => void)} onChange called when `ready` or `reason` changes;
 *   returns the function that stops it
 */

/**
 * Start the service worker and watch for new versions. Call once, at start-up.
 * @param {Object} options
 * @param {() => Promise<void>} options.flush resolves when the store has written everything
 * @param {boolean} [options.enabled=true] false: register nothing
 * @param {string|URL} [options.url] the worker's address
 * @param {() => void} [options.reload] for tests
 * @returns {Update}
 */
export function createUpdate({
  flush,
  enabled = true,
  url = new URL('../sw.js', import.meta.url),
  reload = () => window.location.reload(),
}) {
  const listeners = new Set();
  const state = { ready: false, reason: null };
  /** @type {ServiceWorkerRegistration|null} */
  let registration = null;

  const update = {
    get ready() { return state.ready; },
    get reason() { return state.reason; },
    apply: async () => {},
    offline: async () => false,
    onChange(fn) {
      listeners.add(fn);
      return () => { listeners.delete(fn); };
    },
  };

  function set(change) {
    const before = { ...state };
    Object.assign(state, change);
    if (state.ready === before.ready && state.reason === before.reason) return;
    for (const fn of [...listeners]) {
      try { fn(); } catch (error) { console.error('An update listener failed', error); }
    }
  }

  const without = (reason, words) => {
    state.reason = reason;
    console.info(`No offline copy: ${words}`);
    return update;
  };
  if (!enabled) return without('off', 'switched off for this page.');
  if (!window.isSecureContext) return without('insecure', 'this address is not https.');
  if (!('serviceWorker' in navigator)) return without('unsupported', 'this browser has no service workers.');

  const container = navigator.serviceWorker;

  update.offline = () => new Promise((resolve) => {
    const worker = container.controller;
    if (!worker) { resolve(false); return; }
    const { port1, port2 } = new MessageChannel();
    const finish = (whole) => {
      port1.close();
      container.removeEventListener('controllerchange', replaced);
      resolve(whole);
    };
    const replaced = () => finish(false);
    container.addEventListener('controllerchange', replaced);
    port1.onmessage = (event) => finish(event.data === true);
    try { worker.postMessage({ type: 'check' }, [port2]); } catch { finish(false); }
  });

  // ---- Looking for a new version ----

  const watched = new WeakSet();

  /** Read the registration again; follow every worker in it until its story ends. */
  function look() {
    if (!registration) return;
    const { installing, waiting, active } = registration;
    for (const worker of [installing, waiting, active]) {
      if (!worker || watched.has(worker)) continue;
      watched.add(worker);
      worker.addEventListener('statechange', look);
    }
    set({
      // Without an active worker this is the first install, which goes on by itself.
      ready: Boolean(active && waiting),
      // Nothing left at all: a file did not load during the first install.
      reason: installing || waiting || active ? null : 'failed',
    });
  }

  async function register() {
    try {
      const found = await container.register(url, { updateViaCache: 'none' });
      if (found !== registration) {
        registration = found;
        registration.addEventListener('updatefound', look);
      }
      look();
    } catch (error) {
      console.info('No offline copy: the service worker did not start.', error);
      set({ reason: 'failed' });
    }
  }

  /** An iPad app is resumed far more often than it is opened, so opening alone would not be enough. */
  async function check() {
    if (document.visibilityState !== 'visible') return;
    update.offline(); // mends the copy, if any of it was lost
    // A first install that failed leaves nothing to update: start again.
    const alive = registration && (registration.installing || registration.waiting || registration.active);
    if (!alive) return register();
    try {
      await registration.update();
    } catch {
      // Offline, or the host is away. The next return tries again.
    }
    look();
  }

  // ---- Changing over ----

  // Remembered, because a first install also changes the controller (from none) and must not reload.
  let controlled = Boolean(container.controller);
  let applying = null;
  let reloaded = false;

  function reloadOnce() {
    if (reloaded) return;
    reloaded = true;
    reload();
  }

  container.addEventListener('controllerchange', async () => {
    const wasControlled = controlled;
    controlled = Boolean(container.controller);
    if (applying) return reloadOnce();
    if (!wasControlled) return look();
    // Another window of the app asked for the new version. This page's files may be gone from the
    // cache, so it has to follow, after saving.
    try { await flush(); } catch { /* the page cannot stay on the old version either way */ }
    reloadOnce();
  });

  async function change() {
    await flush();
    const waiting = registration && registration.waiting;
    if (!waiting) return look();
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('The new version did not take over')), APPLY_TIMEOUT_MS);
      const done = () => { clearTimeout(timer); resolve(); };
      container.addEventListener('controllerchange', done, { once: true });
      // A page without a controller is told of the change only here.
      waiting.addEventListener('statechange', () => {
        if (waiting.state === 'activated') done();
        if (waiting.state === 'redundant') {
          clearTimeout(timer);
          reject(new Error('The new version was replaced by a newer one'));
        }
      });
      waiting.postMessage({ type: 'activate' });
    });
    reloadOnce();
  }

  update.apply = () => {
    if (!applying) applying = change().finally(() => { applying = null; look(); });
    return applying;
  };

  // ---- Start ----

  document.addEventListener('visibilitychange', check);
  // After the page's own files: the worker fetches them all again, and the first screen goes first.
  const start = () => { register(); update.offline(); };
  if (document.readyState === 'complete') start();
  else window.addEventListener('load', start, { once: true });
  return update;
}
