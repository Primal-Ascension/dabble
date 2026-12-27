/**
 * The history (screens.md 0.5). It holds Home, at most one screen above it, and one entry for each
 * open layer above that, so that the system's Back always does what the button on the screen does.
 *
 * Every entry carries `{dabble: 1, layers: n}`. An entry that does not have Home right under its
 * screen also carries `home`, the number of steps down to Home, 0 when there is none: that happens
 * after an address was typed by hand, or after `replace` on Home.
 *
 * A layer is told why it goes: 'done' when the app closes it (`closeLayer`, or `navigate` on its way
 * to another screen), 'back' in every other case. Whichever comes first counts, so finishing
 * something never runs its cancel path, whatever `popstate` brings along.
 *
 * Moves through the history answer later, by `popstate`, and WebKit merges two that are made at the
 * same moment. So everything here goes through one queue: a move that must wait holds up the next.
 */
import { HOME, knownAddress } from './routes.js';

/** A move that is not answered for this long is given up, or the app would never navigate again. */
const MOVE_TIMEOUT_MS = 8000;

/**
 * A Back that is answered this soon after the app has closed a layer was made while the layer was
 * still there, and was meant for it. Chromium answers two moves that overlap about 1 ms apart (WebKit
 * makes one of them); a Back made after the layer has gone took 6 ms or more even when a script made it.
 */
const OVERLAP_MS = 4;

/**
 * @param {(address: string, state: any) => void} onScreen shows the screen of an address
 * @param {Window} [win] for tests
 * @param {{overlapMs?: number}} [options] for tests
 */
export function createNav(onScreen, win = window, { overlapMs = OVERLAP_MS } = {}) {
  const { history, location } = win;
  /** Address of the screen that shows; null before the first. */
  let shown = null;
  /** Steps from the screen's own entry down to Home. */
  let toHome = 0;
  /**
   * Open layers, lowest first. `leaving`: its step back in the history is on its way. `reason`: why
   * it goes, null while nobody has asked for that.
   * @type {{close: (reason: 'back'|'done') => void, leaving: boolean, reason: 'back'|'done'|null}[]}
   */
  const layers = [];
  /** State on its way to Home, which is reached by going back. */
  let homeState = null;

  const address = () => location.hash || HOME;
  const usualSteps = (at) => (at === HOME ? 0 : 1);

  function mark(at) {
    const entry = { dabble: 1, layers: layers.length };
    if (toHome !== usualSteps(at)) entry.home = toHome;
    return entry;
  }

  // ---- one thing at a time

  let busy = false;
  const queue = [];

  function enqueue(job) {
    return new Promise((resolve, reject) => {
      queue.push({ job, resolve, reject });
      next();
    });
  }

  /** Runs jobs until one has to wait. An idle queue runs a job at once, inside the tap that asked for it. */
  function next() {
    while (!busy && queue.length > 0) {
      const { job, resolve, reject } = queue.shift();
      busy = true;
      let result;
      try {
        result = job();
      } catch (error) {
        busy = false;
        reject(error);
        continue;
      }
      if (result instanceof Promise) {
        const free = (settle) => (value) => { busy = false; settle(value); next(); };
        result.then(free(resolve), free(reject));
      } else {
        busy = false;
        resolve();
      }
    }
  }

  let answered = null;

  /** Move through the history and wait until it has happened. */
  function go(steps) {
    return new Promise((resolve) => {
      const timer = setTimeout(() => { answered = null; resolve(); }, MOVE_TIMEOUT_MS);
      answered = () => { clearTimeout(timer); answered = null; resolve(); };
      history.go(steps);
    });
  }

  /** When the app last closed layers, until the next move. */
  let closedAt = -Infinity;

  // ---- screens and layers

  function open(at, state) {
    shown = at;
    const wasBusy = busy;
    busy = true; // a screen that navigates while it is being mounted waits until it is
    try {
      onScreen(at, state);
    } finally {
      busy = wasBusy;
      next();
    }
  }

  function closeDownTo(count) {
    while (layers.length > count) {
      const { close, reason } = layers.pop();
      try {
        close(reason || 'back');
      } catch (error) {
        console.error('A layer failed to close', error);
      }
    }
  }

  const leaving = () => layers.filter((layer) => layer.leaving).length;

  /** The first reason stands: who pressed Back has cancelled, whatever the app does a moment later. */
  function give(reason, to = layers) {
    for (const layer of to) layer.reason = layer.reason || reason;
  }

  /** Close the top `n` layers that are not on their way already. */
  function closeTop(n, reason) {
    if (!(n >= 1)) return Promise.resolve(); // slice(-0) would be all of them
    const going = layers.filter((layer) => !layer.leaving).slice(-n);
    give(reason, going);
    for (const layer of going) layer.leaving = true;
    return closeLeaving();
  }

  win.addEventListener('popstate', () => {
    const entry = history.state;
    const overlaps = !answered && performance.now() - closedAt < overlapMs;
    closedAt = -Infinity;
    if (!entry || !entry.dabble) {
      // An address typed by hand. It lies on top of whatever was open.
      toHome += layers.length + 1;
      closeDownTo(0);
      const at = knownAddress(address());
      if (at === HOME) toHome = 0;
      history.replaceState(mark(at), '', at);
      open(at, null);
    } else if (entry.layers > layers.length) {
      // Forward onto a layer that is closed: a layer is never opened again by the history.
      history.go(layers.length - entry.layers);
      return; // whoever waits for a move waits for that one
    } else if (overlaps && (entry.layers < layers.length || address() !== shown)) {
      // Two steps back for one layer: take the second one back, and nobody sees it.
      enqueue(() => go(1));
      return;
    } else {
      closeDownTo(entry.layers);
      const at = address();
      toHome = entry.home !== undefined ? entry.home : usualSteps(at);
      if (at !== shown) {
        const state = at === HOME ? homeState : null;
        open(at, state);
      }
    }
    if (answered) answered();
  });

  /** Replace the entry that is on top by a screen. */
  function replaceBy(at, state, steps) {
    closeDownTo(0);
    toHome = steps;
    history.replaceState(mark(at), '', at);
    open(at, state);
  }

  async function goHome(state) {
    homeState = state;
    const steps = toHome + layers.length;
    if (shown !== HOME && toHome === 0) {
      if (layers.length > 0) await go(-layers.length);
      if (shown !== HOME) replaceBy(HOME, state, 0);
    } else if (steps > 0) {
      await go(-steps);
      if (shown !== HOME) replaceBy(HOME, state, 0); // the history was not what we thought
    }
    homeState = null;
  }

  async function goOver(at, state, replace) {
    // On Home the lowest layer's own entry is kept and becomes the new screen.
    const from = shown;
    const keep = from === HOME && !replace ? 1 : 0;
    await go(keep - layers.length);
    if (shown !== from) return; // Back was pressed in the meantime: stay there
    replaceBy(at, state, keep || toHome);
  }

  const nav = {
    /** Show the address the page was opened with. Call it once, after everything else is ready. */
    start() {
      return enqueue(async () => {
        const entry = history.state;
        if (entry && entry.dabble) { // a reload
          toHome = entry.home !== undefined ? entry.home : usualSteps(address());
          if (entry.layers > 0) {
            for (let i = 0; i < entry.layers; i++) layers.push({ close() {}, leaving: true, reason: null });
            await go(-entry.layers);
          }
          if (shown === null) open(knownAddress(address()), null);
          return;
        }
        const at = knownAddress(address());
        history.replaceState(mark(HOME), '', HOME);
        if (at !== HOME) {
          toHome = 1;
          history.pushState(mark(at), '', at);
        }
        open(at, null);
      });
    },

    /**
     * Go to a screen. Open layers are closed first, as done: whoever navigates has finished with them.
     * @param {string} path
     * @param {{replace?: boolean, state?: any}} [options]
     * @returns {Promise<void>}
     */
    navigate(path, { replace = false, state = null } = {}) {
      const at = knownAddress(path);
      give('done'); // now, because a Back that is already under way may be answered first
      return enqueue(() => {
        give('done'); // and those that were still waiting to open
        if (at === HOME) return shown === HOME && layers.length === 0 ? undefined : goHome(state);
        const onHome = shown === HOME && !replace;
        if (layers.length > (onHome ? 1 : 0)) return goOver(at, state, replace);
        if (!onHome || layers.length === 1) return replaceBy(at, state, onHome ? 1 : toHome);
        toHome = 1;
        history.pushState(mark(at), '', at);
        return open(at, state);
      });
    },

    /** Close the top layer, or leave the screen for Home. Nothing happens on Home itself. */
    back() {
      if (layers.length > leaving()) return closeTop(1, 'back');
      const from = shown;
      return enqueue(() => {
        if (shown !== from || from === HOME || layers.length > 0) return undefined; // two quick taps
        return toHome === 0 ? goHome(null) : go(-1);
      });
    },

    /**
     * Something now lies over the screen, and Back closes it first. Call it inside the tap that opens
     * it: browsers may skip entries made without one. A layer opened in the same breath as another
     * was closed takes over that one's entry.
     * @param {(reason: 'back'|'done') => void} close called once, when the layer goes. 'back': the
     *   painter turned back, so cancel, or take the safe answer. 'done': the app closed it
     * @returns {Object} for closeLayerOf
     */
    openLayer(close) {
      const layer = { close, leaving: false, reason: null };
      enqueue(() => {
        const old = leaving();
        const add = () => {
          if (old > 0) closeDownTo(layers.length - 1);
          layers.push(layer);
          if (old === 0) history.pushState(mark(address()), '');
        };
        return old > 1 ? go(1 - old).then(add) : add();
      });
      return layer;
    },

    /**
     * Close the top `n` layers in one go, as done. Their `close` runs when the history has moved.
     * @param {number} [n=1]
     * @returns {Promise<void>}
     */
    closeLayer(n = 1) { return closeTop(n, 'done'); },

    /**
     * Close one layer, and those above it. Closing it twice does no harm.
     * @param {Object} layer from openLayer
     * @param {'back'|'done'} [reason] 'back' for a tap that means the same as Back
     * @returns {Promise<void>}
     */
    closeLayerOf(layer, reason = 'done') {
      if (layer.leaving) return Promise.resolve();
      const at = layers.indexOf(layer);
      // Not on the pile yet when the history is still busy with the step before.
      const going = at >= 0 ? layers.slice(at) : [layer];
      give(reason, going);
      for (const each of going) each.leaving = true;
      return closeLeaving();
    },

    /** Run `work` when no move is under way. A screen it mounts may navigate at once, as in `open`. */
    inTurn(work) { return enqueue(() => { work(); }); },

    /** Address of the screen that shows, or that will when the store has answered (gate.js). */
    get shown() { return shown; },
    /** How many layers are open. */
    get depth() { return layers.length; },
  };

  /** Later in the same task, so that a layer opened right after can take over the entry. */
  function closeLeaving() {
    return Promise.resolve().then(() => enqueue(() => {
      const count = leaving();
      return count > 0 ? go(-count).then(() => { closedAt = performance.now(); }) : undefined;
    }));
  }

  return nav;
}
