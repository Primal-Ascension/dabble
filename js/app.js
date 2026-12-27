/**
 * The app shell: builds the services every screen shares (`ctx`), shows one screen at a time, and
 * passes on what happens to the page. Behaviour: SPEC 8.6 and routing/sops/screens.md 0.4 to 0.9.
 *
 * A screen is a module in ui/screens/ with
 *
 *     mount(root, ctx, route): {unmount(), hide?(), show?()}
 *
 * `mount` is synchronous; the screen shows its own loading state and checks `route.signal.aborted`
 * after every await. Screens reach the services below only through `ctx`, never by importing them.
 */
import * as config from './config.js';
import { createEmitter } from './core/events.js';
import { createConfetti } from './fx/confetti.js';
import { createSound } from './fx/sound.js';
import * as image from './intake/image.js';
import { SAMPLES, renderSample, sampleThumb } from './intake/samples.js';
import { createUpdate } from './pwa.js';
import { StoreError, openStore, settings } from './store/db.js';
import { errorPanel } from './ui/components.js';
import { createOverlays } from './ui/overlays.js';
import * as done from './ui/screens/done.js';
import * as home from './ui/screens/home.js';
import * as fresh from './ui/screens/new.js';
import * as paint from './ui/screens/paint.js';
import { createGate } from './ui/shell/gate.js';
import { watchPage } from './ui/shell/lifecycle.js';
import { createNav } from './ui/shell/nav.js';
import { guardPage } from './ui/shell/page-guards.js';
import { parseRoute } from './ui/shell/routes.js';
import { createSaver } from './ui/shell/saver.js';
import { format, t } from './ui/strings.js';

const SCREENS = { home, new: fresh, paint, done };

const host = (id) => document.getElementById(id);
const root = host('app');
const options = new URLSearchParams(location.search);

// ---- Services --------------------------------------------------------------------------------

const nav = createNav((address, state) => gate.show(address, state));
const gate = createGate({ mount: showScreen, nav });
const overlays = createOverlays({ layers: host('layers'), toasts: host('toasts'), screen: root, nav });
const sound = createSound({ enabled: settings.get('sound', true) });
const confetti = createConfetti(host('confetti'));
const saver = createSaver({
  getStore: () => ctx.store,
  onAllSaved: () => ctx.toast(t('unsaved.saved')),
});

/** Loaded with the first piece of work, so that the app starts without it. */
function engineCall(name, optionsAt) {
  return async (...args) => {
    const client = await import('./engine/client.js').catch((cause) => {
      throw Object.assign(new Error('The engine did not load'), { name: 'EngineError', code: 'engine', cause });
    });
    if (options.get('engine') === 'stub') args[optionsAt] = { ...args[optionsAt], stub: true };
    return client[name](...args);
  };
}

/** The waiting photo. A check that ends after the painter has gone Home still changes it, so Home listens. */
function createDraft() {
  const events = createEmitter();
  let draft = null;
  const put = (next) => { draft = next; events.emit('change'); };
  return { get: () => draft, set: put, clear: () => put(null), onChange: (fn) => events.on('change', fn) };
}

let opening = null;

/**
 * Open the store, unless it is open already: an open one reconnects by itself. While an opening is
 * under way, everybody gets the promise of that one.
 * @returns {Promise<Object>} rejects with the StoreError, which is then `ctx.storeError`
 */
function reopenStore() {
  if (ctx.store) return Promise.resolve(ctx.store);
  if (!opening) {
    opening = openStore().then((store) => {
      ctx.store = store;
      ctx.storeError = null;
      saver.retry();
      return store;
    }, (error) => {
      ctx.storeError = error instanceof StoreError ? error : new StoreError('unavailable', undefined, error);
      throw ctx.storeError;
    }).finally(() => { opening = null; });
  }
  return opening;
}

/** On this PC the worker would go on serving old files while people work on them: ?sw=1 asks for it. */
const onThisPc = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);

/**
 * What a screen gets. Every member is a plain property, so that a test can replace one.
 *
 * `store` and `storeError` are both null while the store is still opening for the first time. Only Home
 * ever sees that (ui/shell/gate.js): the shell calls its `show()` once one of the two is set.
 *
 * Beyond SPEC 8.6, `sheet` also takes `variant`: 'sheet' (default), 'menu' (small, beside the element
 * given as `anchor`) or 'dialog' (high on the screen, for a text field and its keyboard), and
 * `testid`, which goes on the panel itself. Its
 * `onClose` gets the reason, 'back' or 'done', as the `close` of a layer does; its own `close()` is
 * 'done'.
 */
const ctx = {
  navigate: (path, how) => { nav.navigate(path, how); },
  back: () => { nav.back(); },
  openLayer: (close) => { nav.openLayer(close); },
  closeLayer: (n) => { nav.closeLayer(n); },
  ...overlays,
  draft: createDraft(),
  store: null,
  storeError: null,
  reopenStore,
  saver,
  engine: {
    generateInWorker: engineCall('generateInWorker', 2),
    previewLevel: engineCall('previewLevel', 3),
  },
  intake: {
    pickPhoto: image.pickPhoto,
    framePhoto: image.framePhoto,
    workImageFrom: image.workImageFrom,
    decodeToWorkImage: image.decodeToWorkImage,
    thumbFrom: image.thumbFrom,
    SAMPLES,
    renderSample,
    sampleThumb,
  },
  sound,
  confetti,
  settings,
  config: { ...config },
  t,
  format,
  update: createUpdate({
    flush: () => (ctx.store ? ctx.store.flush() : Promise.resolve()),
    enabled: !onThisPc || options.has('sw'),
  }),
};

// ---- Screens ---------------------------------------------------------------------------------

/** `?debug=1`: what the tests look at. Paint adds puzzle, game and view; Done adds puzzle. */
const debug = options.get('debug') === '1' ? { ctx, screen: null, puzzle: null, game: null, view: null } : null;
if (debug) window.__dabble = debug;

/** @type {{name: string, handle: any, leave: AbortController}|null} */
let current = null;

/** A failing screen must not take the shell down with it. */
function attempt(what, work) {
  try {
    return work();
  } catch (error) {
    console.error(`${what} failed`, error);
    return undefined;
  }
}

function leaveScreen() {
  if (!current) return;
  const { name, handle, leave } = current;
  current = null;
  leave.abort();
  attempt(`Leaving ${name}`, () => handle && handle.unmount());
  if (name === 'done') confetti.clear();
  if (debug) Object.assign(debug, { screen: null, puzzle: null, game: null, view: null });
  root.replaceChildren();
}

function showScreen(address, state) {
  leaveScreen();
  const { name, path, params, query } = parseRoute(address);
  const leave = new AbortController();
  current = { name, handle: null, leave };
  document.body.dataset.screen = name;
  if (debug) debug.screen = name;
  const route = { path, params, query, state, signal: leave.signal };
  const handle = attempt(`Opening ${name}`, () => SCREENS[name].mount(root, ctx, route));
  if (handle) current.handle = handle;
  else root.replaceChildren(errorPanel({ title: t('boot.error') }));
  host('splash')?.remove(); // until the first screen the wall with the wordmark stands in
  // VoiceOver and the keyboard start at the top of the new screen, unless it chose a place itself.
  if (!root.contains(document.activeElement)) root.focus({ preventScroll: true });
}

// ---- The page --------------------------------------------------------------------------------

guardPage();

watchPage({
  onHide() {
    if (current && current.handle && current.handle.hide) attempt('hide()', () => current.handle.hide());
    if (ctx.store) ctx.store.flush();
  },
  onShow() {
    saver.retry();
    if (current && current.handle && current.handle.show) attempt('show()', () => current.handle.show());
  },
});

settings.onChange((key, value) => {
  if (key === 'sound') sound.setEnabled(value === undefined ? true : value);
});

// Every button ticks, before its own handler runs. `data-sound` names another sound, or none.
document.addEventListener('click', (event) => {
  const target = event.target instanceof Element && event.target.closest('button, [role="button"], [data-sound]');
  if (!target) return;
  sound.unlock();
  const name = target.dataset.sound || 'tap';
  if (name !== 'none') sound.play(name);
}, true);

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && nav.depth > 0) nav.back();
});

document.title = config.APP_NAME;
host('boot').remove();
nav.start();
// The answer never takes longer than the time limit in openStore.
reopenStore().catch(() => {}).then(() => {
  const early = current; // Home, when it could not wait
  gate.open();
  // Whoever is on show and stays has seen no store yet.
  if (early && early === current && early.handle && early.handle.show) attempt('show()', () => early.handle.show());
});
