/**
 * Making one painting: the working image, the engine, the two pictures of Look, and storing it
 * (screens.md 3). Each part keeps its result, so Try again repeats only the one that failed.
 */
import { DPR_CAP } from '../../../config.js';
import { serializePuzzle } from '../../../core/puzzle.js';
import { releaseCanvas } from '../../../intake/image.js';
import { renderPicture, renderThumb } from '../../../paint/export.js';
import { inSafariTab, isTestCopy } from '../../components.js';
import { reducedMotion } from '../../dom.js';
import { createLookStep } from './look-step.js';
import { createWatch } from './stages.js';
import { createWaitStep } from './wait-step.js';
import { letGo, onlyInMemory } from './waiting.js';
import { StepError, during, wordsFor } from './words.js';

const THUMB_LONG_SIDE = 512;
/** Look fades out this long before Paint comes in. */
const FADE_MS = 150;
/** Codes after which the app has to be closed, and what is only in memory goes with it. */
const CLOSING_CODES = ['lost', 'unavailable'];
/** The engine fell silent while the app was in the background: start it once more. */
const AGAIN = Symbol('again');

/**
 * @param {Object} options
 * @param {Object} options.ctx
 * @param {HTMLElement} options.host the root of the screen
 * @param {Object} options.picture from picture.js
 * @param {Object} options.source what the painting is made from
 * @param {import('../../../config.js').LevelConfig} options.level
 * @param {() => void} options.onChange `state` has changed
 * @param {() => void} options.onReframe
 */
export function createJob({ ctx, host, picture, source, level, onChange, onReframe }) {
  let dropped = false;
  let state = 'generating';
  let work = null;
  let puzzle = null;
  let pictures = null;
  let thumb = null;
  /** The first part that is not done yet. */
  let part = 'prepare';
  let engine = null;
  /** Ends the wait for the part that runs now: with AGAIN or an error. */
  let interrupt = null;

  const wait = createWaitStep({ ctx, level, url: null, aspect: 4 / 3, onCancel: () => ctx.back(), onRetry: run });
  let look = null;
  host.append(wait.el);
  picture.framed().then(({ url, width, height }) => { if (!dropped && !look) wait.setPhoto(url, width / height); }, () => {});

  const watch = createWatch((returned) => {
    if (returned && part === 'segment') interrupt.resolve(AGAIN);
    else if (returned) watch.beat();
    else interrupt.reject(new StepError('engine', Object.assign(new Error('No progress for a minute'), { code: 'stuck' })));
  });

  function setState(next) {
    state = next;
    onChange();
  }

  /** Wait for some work, but no longer than the watch allows. */
  function guarded(promise) {
    const silence = new Promise((resolve, reject) => { interrupt = { resolve, reject }; });
    watch.beat();
    return Promise.race([promise, silence]);
  }

  async function segment() {
    for (;;) {
      const mine = engine = new AbortController();
      const result = await guarded(during('engine', ctx.engine.generateInWorker(work.image, level.id, {
        signal: mine.signal,
        focus: picture.framing.focus,
        onProgress(fraction, stage) {
          if (dropped || mine.signal.aborted) return;
          watch.beat();
          wait.progress(stage, fraction);
        },
      })));
      if (result !== AGAIN) return result;
      mine.abort();
    }
  }

  async function drawPictures() {
    // As large as either orientation of this screen can show them.
    const longSide = Math.round((Math.max(host.clientWidth, host.clientHeight) / 2) * Math.min(DPR_CAP, window.devicePixelRatio || 1));
    const bare = new Uint8Array(puzzle.regionCount);
    const made = [];
    try {
      made.push(await renderPicture(puzzle, { longSide }));
      if (!dropped) wait.progress('look', 0.5);
      made.push(await renderPicture(puzzle, { filled: bare, longSide }));
      if (!dropped) wait.progress('look', 0.9);
      thumb = await renderThumb(puzzle, bare, THUMB_LONG_SIDE).catch((error) => {
        console.warn('No thumbnail', error);
        return null;
      });
      return made;
    } catch (error) {
      made.forEach(releaseCanvas);
      throw error;
    }
  }

  async function run() {
    setState('generating');
    wait.restart(part);
    try {
      if (part === 'prepare') {
        work = await guarded(picture.workImage(level.id));
        if (dropped) return;
        wait.progress('segment', 0);
        part = 'segment';
      }
      if (part === 'segment') {
        puzzle = await segment();
        if (dropped) return;
        work.image = null; // some 10 MB that nobody needs any more
        wait.progress('look', 0);
        part = 'look';
      }
      const drawing = drawPictures();
      try {
        pictures = await guarded(during('engine', drawing));
      } catch (error) {
        drawing.then((late) => late.forEach(releaseCanvas), () => {}); // given up on, but it may still finish
        throw error;
      }
      if (dropped) {
        pictures.forEach(releaseCanvas);
        return;
      }
      watch.stop();
      showLook();
    } catch (error) {
      watch.stop();
      if (engine) engine.abort();
      if (dropped || error.name === 'AbortError') return;
      wait.fail(wordsFor(ctx.t, error));
      setState('gen-error');
    }
  }

  // ---- Look

  function showLook() {
    look = createLookStep({
      ctx, level, puzzle, finished: pictures[0], lines: pictures[1], canReframe: source.kind !== 'sample',
      on: { onStart: start, onLevel: () => ctx.back(), onReframe, onGallery: () => ctx.navigate('#/') },
    });
    host.append(look.el);
    wait.destroy();
    setState('look');
    look.heading.focus({ preventScroll: true });
    tellAboutSafari();
  }

  /** In a Safari tab, before the first painting is stored: say where it will live. */
  async function tellAboutSafari() {
    if (!inSafariTab() || isTestCopy() || !ctx.store) return;
    const paintings = await ctx.store.list().catch(() => null);
    if (!dropped && paintings && paintings.length === 0) look.setInstall(true);
  }

  async function start() {
    if (state === 'starting') return;
    look.setStarting(true);
    setState('starting');
    let id = null;
    try {
      if (!ctx.store) await ctx.reopenStore();
      if (dropped) return;
      id = await ctx.store.create({
        title: source.title, level: level.id, width: puzzle.width, height: puzzle.height,
        regionCount: puzzle.regionCount, colorCount: puzzle.colorCount,
        puzzle: serializePuzzle(puzzle), photo: work.photo, thumb,
      });
    } catch (cause) {
      if (dropped) return;
      const words = wordsFor(ctx.t, new StepError('store', cause));
      look.fail(words, { photoToo: source.kind === 'photo' && CLOSING_CODES.includes(words.code) && onlyInMemory(source.blob) });
      setState('look-error');
      return;
    }
    if (!dropped && !reducedMotion()) {
      look.fadeOut(FADE_MS);
      await new Promise((resolve) => { setTimeout(resolve, FADE_MS); });
    }
    if (dropped) {
      // The painter went back meanwhile, so this painting was never wanted.
      ctx.store.remove(id).catch((error) => console.warn('A painting nobody wanted stays', error));
      return;
    }
    if (source.kind === 'photo') letGo(ctx, source.blob);
    ctx.navigate(`#/paint/${encodeURIComponent(id)}`, { state: { first: true } });
  }

  return {
    level,
    run,
    get state() { return state; },
    /** True from Look on. */
    get looking() { return look !== null; },
    get heading() { return (look || wait).heading; },
    layout() { (look || wait).layout(); },
    hide() { watch.hide(); },
    show() { watch.show(); },

    /** Stop everything and forget the result. A painting that is just being stored is removed again. */
    drop() {
      dropped = true;
      watch.stop();
      if (engine) engine.abort();
      wait.destroy();
      if (look) look.destroy();
    },
  };
}
