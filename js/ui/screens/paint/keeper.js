/**
 * Paint's clock and its saves (screens.md 4.10). Every save goes to `ctx.saver`, which outlives the
 * screen. So does the making of a thumbnail: it is drawn only once the progress itself is stored. And the
 * finished picture, which is left for Done.
 */
import { context2d, createCanvas, releaseCanvas } from '../../../intake/image.js';
import { renderThumb } from '../../../paint/export.js';
import { put } from '../../handoff.js';

const TICK_MS = 1000;
/** The clock stops this long after the last touch. */
const IDLE_MS = 30000;
const THUMB_SIDE = 512; // as thumbFrom() makes them
/** Longer side of the finished picture that is left for Done, at most. */
const HAND_OVER_SIDE = 1536;
/** Paint goes to Done this long after the last piece at the latest, also when the picture is not whole yet. */
const FINISH_LIMIT_MS = 4000;

/** The number of the newest save of each painting: a thumbnail must not bring older progress back. */
const newest = new Map();
let count = 0;

function hand(ctx, id, progress, fields) {
  newest.set(id, ++count);
  ctx.saver.save(id, progress, fields);
  return count;
}

/** @returns {Promise<boolean>} true once the store has it; false when a save failed */
function whenStored(saver, id) {
  return new Promise((resolve) => {
    let off = () => {};
    const look = () => {
      const state = saver.pending(id);
      if (state && !state.failed) return;
      off();
      resolve(!state);
    };
    off = saver.onChange(look);
    look();
  });
}

/**
 * Wait until this save is stored, draw the painting small, and save again with the picture. Gives up
 * without a word when anything comes in between: the card then shows an older picture and right numbers.
 * @param {{puzzle: Object, filled: Uint8Array, id: string, save: number, progress: Object, fields: Object}} what
 */
export async function addThumb(ctx, { puzzle, filled, id, save, progress, fields }) {
  const isNewest = () => newest.get(id) === save;
  if (!await whenStored(ctx.saver, id) || !isNewest()) return;
  try {
    const thumb = await renderThumb(puzzle, filled, THUMB_SIDE);
    // It may have been deleted meanwhile, and a save would then only fail.
    if (!isNewest() || !(await ctx.store.list()).some((meta) => meta.id === id)) return;
    if (isNewest()) hand(ctx, id, progress, { ...fields, thumb });
  } catch (error) {
    console.warn('No thumbnail this time', error);
  }
}

/**
 * Leaves the finished picture for Done, which hangs it until it has drawn its own. It is a copy of the
 * view's bitmap of the whole picture, because the view empties its canvases when the screen is left.
 * @param {{id: string, host: HTMLElement, view: import('../../../paint/view.js').PaintView}} options `host` of the view
 * @returns {{outdated: () => void, leaveAfter: (ms: number) => Promise<void>, stop: () => void}} `outdated`: that
 *   bitmap has to be drawn anew as a whole. `leaveAfter`: leave it once `ms` are over and it is whole, and resolve. At
 *   the limit it resolves with nothing left, as it does without memory: Done does without. After `stop` it never does
 */
export function createHandOver({ id, host, view }) {
  let drawn = false;
  let turn = 0;
  let timer = 0;
  let over = false;
  let leave = null; // set while only the picture is waited for

  function outdated() {
    drawn = false;
    const mine = ++turn;
    // A frame may still come after the app has gone, and iPadOS may then empty the canvases: only what is drawn after
    // the return counts, and the return asks again.
    if (document.hidden) return;
    view.whenIdle().then(() => {
      if (mine !== turn) return;
      drawn = true;
      if (leave) leave();
    });
  }

  function stop() {
    over = true;
    clearTimeout(timer);
    document.removeEventListener('visibilitychange', outdated);
  }

  const leaveAfter = (ms) => new Promise((resolve) => {
    timer = setTimeout(() => {
      leave = () => {
        if (over) return;
        stop();
        if (drawn) leavePicture(id, host.querySelector('canvas')); // the lowest one (paint/view.js)
        resolve();
      };
      if (drawn) leave();
      // Set only now: iPadOS stops the clock of an app that is away, and it needs the time after the return.
      else timer = setTimeout(leave, FINISH_LIMIT_MS - ms);
    }, ms);
  });

  document.addEventListener('visibilitychange', outdated);
  outdated();
  return { outdated, leaveAfter, stop };
}

function leavePicture(id, whole) {
  if (!whole) return;
  const scale = Math.min(1, HAND_OVER_SIDE / Math.max(whole.width, whole.height));
  const [width, height] = [whole.width, whole.height].map((side) => Math.max(1, Math.round(side * scale)));
  let source = null;
  try {
    source = createCanvas(width, height);
    context2d(source).drawImage(whole, 0, 0, width, height);
    put(id, { source, width, height, release: () => releaseCanvas(source) });
  } catch (error) {
    if (source) releaseCanvas(source);
    console.warn('Done has to draw the picture itself', error);
  }
}

/**
 * @param {{ctx: Object, id: string, puzzle: Object, game: import('../../../paint/game.js').Game,
 *   view: import('../../../paint/view.js').PaintView, onTick?: () => void}} options `onTick` runs once a second
 */
export function createKeeper({ ctx, id, puzzle, game, view, onTick = () => {} }) {
  let saveTimer = 0;
  let touchedAt = -Infinity;
  let countedAt = performance.now();

  const isRunning = () => !document.hidden && performance.now() - touchedAt < IDLE_MS && game.filledCount < game.total;

  /** Once a second, because the game takes at most 5 s at a time. */
  function count1() {
    const now = performance.now();
    if (isRunning()) game.addTime(now - countedAt);
    countedAt = now;
  }

  const clock = setInterval(() => { count1(); onTick(); }, TICK_MS);

  function saveNow({ thumb = false } = {}) {
    clearTimeout(saveTimer);
    saveTimer = 0;
    count1();
    const progress = { v: 1, game: game.snapshot(), view: view.getViewState() };
    const fields = { filledCount: game.filledCount, complete: game.filledCount === game.total, elapsedMs: game.elapsedMs };
    const save = hand(ctx, id, progress, fields);
    if (thumb) addThumb(ctx, { puzzle, filled: game.filled, id, save, progress, fields });
    return progress;
  }

  return {
    /** Something changed: it is stored within a second, however busy the painter is. */
    saveSoon() {
      if (!saveTimer) saveTimer = setTimeout(saveNow, ctx.config.SAVE_MAX_WAIT_MS);
    },

    saveNow,

    /** A touch anywhere on the screen. */
    touched() {
      if (!isRunning()) countedAt = performance.now();
      touchedAt = performance.now();
    },

    /** Until the next touch. */
    rest() {
      count1();
      touchedAt = -Infinity;
    },

    /** Call saveNow() first: what is not saved then is not saved here. */
    destroy() {
      clearTimeout(saveTimer);
      clearInterval(clock);
    },
  };
}
