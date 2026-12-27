/** The stages of the wait: which line shows and how far the bar is (screens.md 3.3). Pure but for timers. */

/** In their order. The first and the last are the screen's own, the others come from the engine. */
export const STAGES = Object.freeze(['prepare', 'segment', 'trace', 'simplify', 'labels', 'look']);
/** A line stays at least this long. */
export const STAGE_MIN_MS = 400;
/** After this long on one line, a second one says that it is still going on. */
export const SLOW_MS = 12000;
/** No progress for this long while the app is in front: the engine is stuck. A guess, to be set after
 *  the first Insane run on the iPad. */
export const STUCK_MS = 60000;
/** The same after coming back from the background; then the engine is started once more. */
export const STUCK_AFTER_RETURN_MS = 20000;

/** Shares of the bar: the engine's own 0 to 1 lies between these two. */
const ENGINE_FROM = 0.05;
const ENGINE_TO = 0.95;

/**
 * @param {string} stage one of STAGES
 * @param {number} fraction 0 to 1: of the engine's whole work for its four stages, else of the stage
 * @returns {number} 0 to 1 of the bar
 */
export function shareOf(stage, fraction) {
  const part = Math.min(1, Math.max(0, fraction || 0));
  if (stage === 'prepare') return ENGINE_FROM * part;
  if (stage === 'look') return ENGINE_TO + (1 - ENGINE_TO) * part;
  return ENGINE_FROM + (ENGINE_TO - ENGINE_FROM) * part;
}

/**
 * Shows one stage line after the other: never one that is unknown or already past, and none for less
 * than STAGE_MIN_MS. Lines that come too fast are skipped.
 * @param {{show: (stage: string) => void, slow: (on: boolean) => void}} on
 * @returns {{set: (stage: string) => void, restart: (stage: string) => void, stop: () => void}}
 *   `restart` begins again at a stage, after Try again
 */
export function createStageLine({ show, slow }) {
  let shown = -1;
  let wanted = -1;
  let since = 0;
  let nextTimer = 0;
  let slowTimer = 0;

  function put(index) {
    clearTimeout(nextTimer);
    clearTimeout(slowTimer);
    nextTimer = 0;
    shown = wanted = index;
    since = Date.now();
    slow(false);
    show(STAGES[index]);
    slowTimer = setTimeout(() => slow(true), SLOW_MS);
  }

  return {
    set(stage) {
      const index = STAGES.indexOf(stage);
      if (index <= wanted) return; // -1, an unknown name, is never more
      wanted = index;
      const left = shown < 0 ? 0 : since + STAGE_MIN_MS - Date.now();
      if (left <= 0) put(wanted);
      else if (!nextTimer) nextTimer = setTimeout(() => put(wanted), left);
    },
    restart(stage) { put(STAGES.indexOf(stage)); },
    stop() {
      clearTimeout(nextTimer);
      clearTimeout(slowTimer);
      nextTimer = 0;
    },
  };
}

/**
 * Calls `onSilence` when nobody has called `beat` for a while. Time in the background does not count, also
 * when a last `beat` comes there: the engine may work on for a moment before iPadOS freezes it.
 * @param {(returned: boolean) => void} onSilence `returned` when the silence followed a return
 * @returns {{beat: () => void, hide: () => void, show: () => void, stop: () => void}}
 */
export function createWatch(onSilence) {
  let timer = 0;
  let running = false;
  let hidden = false;
  const wait = (ms, returned) => {
    clearTimeout(timer);
    timer = setTimeout(() => { running = false; onSilence(returned); }, ms);
  };
  return {
    beat() {
      running = true;
      if (!hidden) wait(STUCK_MS, false);
    },
    hide() {
      hidden = true;
      clearTimeout(timer);
    },
    show() {
      hidden = false;
      if (running) wait(STUCK_AFTER_RETURN_MS, true);
    },
    stop() { running = false; clearTimeout(timer); },
  };
}
