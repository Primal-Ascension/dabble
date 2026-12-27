/**
 * Pictures of a painting without the paint view: the finished picture, thumbnails, level cards and
 * the replay (SPEC 7.2, "Export"). Everything is drawn by renderer.js. No DOM beyond canvases.
 */
import { DPR_CAP, PAPER_SHIFT_MAX } from '../config.js';
import { oklabToSrgb8, srgb8ToOklab } from '../core/color.js';
import { context2d, createCanvas, intakeError, releaseCanvas } from '../intake/image.js';
import { createBitmap, createRenderer, wholeView } from './renderer.js';

/** @typedef {import('../core/puzzle.js').Puzzle} Puzzle */

const THUMB_QUALITY = 0.85;
/** Work per slice, in pieces: some milliseconds, so that the page goes on answering. */
const SLICE = 400;
/** The same for one frame of the replay. Never the whole picture in one go: WebKit gives up on its
 *  drawing process, and with it the page, when that has more than 15 s of work waiting. */
const FRAME_SLICE = 1500;

const pause = () => new Promise((done) => { setTimeout(done, 0); });

function stopWhenAborted(signal) {
  if (signal && signal.aborted) throw new DOMException('The picture is not wanted any more', 'AbortError');
}

/** The renderer reads `filled` live, so a picture made in slices needs a copy of its own. */
function filledCopy(puzzle, filled) {
  return filled ? Uint8Array.from(filled) : new Uint8Array(puzzle.regionCount).fill(1);
}

/**
 * The same puzzle, for which `choosePaper` finds this paper. The renderer takes the paper that keeps furthest
 * from the palette, so the other papers it could take are put at the end of the palette. The pieces take their
 * paints by number from its front, and never see them. The two papers next to this one stay free: when a paint
 * of the puzzle lies on this very paper, it is one of those, 0.01 lighter or darker, which nobody can see.
 * @param {Puzzle} puzzle
 * @param {number[]} paper sRGB bytes, from choosePaper
 * @returns {Puzzle} shares everything but the palette
 */
export function withPaper(puzzle, paper) {
  const [L, a, b] = toLab(paper);
  const others = [];
  const steps = Math.round(PAPER_SHIFT_MAX * 100);
  for (let step = -steps; step <= steps; step++) {
    if (Math.abs(step) < 2) continue;
    const rgb = [0, 0, 0];
    oklabToSrgb8(L + step / 100, a, b, rgb);
    others.push(...rgb);
  }
  return { ...puzzle, palette: Uint8Array.of(...puzzle.palette, ...others) };
}

function toLab([r, g, b]) {
  const lab = [0, 0, 0];
  srgb8ToOklab(r, g, b, lab);
  return lab;
}

/**
 * The picture without numbers and highlight.
 * @param {Puzzle} puzzle
 * @param {Object} options
 * @param {Uint8Array | null} [options.filled] N, 1 means painted; null for all painted
 * @param {number} options.longSide pixels of the longer side
 * @param {'open' | 'all'} [options.outlines] 'open' leaves them out between painted pieces, 'all'
 *   draws them there too (level cards)
 * @param {number[] | null} [options.paper] sRGB bytes, from choosePaper, for pictures side by side that are to
 *   lie on one paper; without it the paper is the one that goes with the puzzle's own paints
 * @param {AbortSignal | null} [options.signal] when it aborts, drawing stops at the next slice and the
 *   canvas is set to size 0
 * @returns {Promise<HTMLCanvasElement>} the caller sets it to size 0 when done with it
 * @throws an error with code 'memory' when there is no canvas to be had, one named AbortError after `signal`
 */
export async function renderPicture(puzzle, { filled = null, longSide, outlines = 'open', paper = null, signal = null }) {
  stopWhenAborted(signal);
  const scale = longSide / Math.max(puzzle.width, puzzle.height);
  const canvas = createCanvas(
    Math.max(1, Math.round(puzzle.width * scale)), Math.max(1, Math.round(puzzle.height * scale)));
  try {
    const renderer = createRenderer(paper ? withPaper(puzzle, paper) : puzzle, { filled: filledCopy(puzzle, filled), outlines, details: false });
    const bitmap = createBitmap(canvas, renderer, puzzle);
    bitmap.reset(wholeView(puzzle, canvas.width, canvas.height, DPR_CAP));
    while (bitmap.step(SLICE) > 0 && !bitmap.done) {
      await pause();
      stopWhenAborted(signal);
    }
    return canvas;
  } catch (error) {
    releaseCanvas(canvas);
    throw error;
  }
}

/**
 * @param {Puzzle} puzzle
 * @param {Uint8Array | null} filled as in renderPicture
 * @param {number} longSide
 * @returns {Promise<Blob>} JPEG
 * @throws an error with code 'memory'
 */
export async function renderThumb(puzzle, filled, longSide) {
  const canvas = await renderPicture(puzzle, { filled, longSide });
  try {
    return await new Promise((resolve, reject) => {
      canvas.toBlob((blob) => (blob ? resolve(blob) : reject(intakeError('memory'))), 'image/jpeg', THUMB_QUALITY);
    });
  } finally {
    releaseCanvas(canvas);
  }
}

/** Share of the pieces painted at a share t of the time: a calm start and end, quick between. */
const pace = (t) => t * t * (3 - 2 * t) * 0.6 + t * 0.4;

/**
 * Paint the picture again in the order it was painted.
 * @param {HTMLCanvasElement} canvas sized by the caller; it is left alone until play()
 * @param {Puzzle} puzzle
 * @param {Uint32Array} order piece ids
 * @param {Object} options
 * @param {number} options.ms whole length
 * @param {(regionId: number, index: number) => void} [options.onPiece] once per drawn frame, for the
 *   last piece of that frame
 * @param {() => void} [options.onEnd] called once, when the last piece is there
 * @returns {{play: () => void, finish: () => void, destroy: () => void, redraw: () => void}} play()
 *   starts from blank paper; finish() jumps to the end, within some frames; destroy() calls nothing; redraw() draws the
 *   present state again, for when iPadOS has emptied the canvas
 * @throws an error with code 'memory'
 */
export function createReplay(canvas, puzzle, order, { ms, onPiece = () => {}, onEnd = () => {} }) {
  context2d(canvas); // fails now rather than in play()
  const filled = new Uint8Array(puzzle.regionCount);
  let renderer = null;
  let bitmap = null;
  let frame = 0;
  let startedAt = 0;
  let seenAt = 0; // time of the last frame
  let painted = 0;
  let opening = true; // the blank picture is not there yet
  let closing = false; // every piece is there; the last clean redraw is under way, or done
  let ended = false;
  let dead = false;

  function prepare() {
    renderer = createRenderer(puzzle, { filled, details: false });
    bitmap = createBitmap(canvas, renderer, puzzle);
    bitmap.reset(wholeView(puzzle, canvas.width, canvas.height, DPR_CAP));
  }

  const nextFrame = () => { frame = frame || requestAnimationFrame(tick); };

  /** Paint what is due by now. */
  function advance(now) {
    const share = ms > 0 ? Math.min(1, Math.max(0, now - startedAt) / ms) : 1;
    const due = Math.max(painted, Math.floor(pace(share) * order.length + 1e-6));
    const from = painted;
    for (; painted < due; painted++) filled[order[painted]] = 1;
    for (let i = from; i < due; i++) renderer.touch(order[i]);
    // After a stall there may be many pieces to catch up on. A patch costs about 25 pieces' work,
    // the picture 1.6 a piece.
    if (due - from > puzzle.regionCount / 16) bitmap.invalidate();
    else for (let i = from; i < due; i++) bitmap.patch(renderer.pieceRect(bitmap.view, order[i]));
    if (due > from) onPiece(order[due - 1], due - 1);
    if (share >= 1 && !closing) {
      // Pieces painted one by one differ from the finished picture by a few edge pixels: end on that one.
      closing = true;
      bitmap.invalidate();
    }
  }

  function tick(now) {
    frame = 0;
    const passed = now - seenAt;
    seenAt = now;
    if (!bitmap.done) {
      // The clock stands still while the blank picture is drawn, and while an emptied one is drawn again.
      // Not after a stall: on a slow machine those redraws would make the replay much longer than `ms`.
      if (opening) startedAt += passed;
      bitmap.step(FRAME_SLICE);
      if (bitmap.done) opening = false;
    } else if (closing) {
      if (!ended) {
        ended = true;
        onEnd();
      }
      return;
    } else {
      advance(now);
    }
    if (!dead) nextFrame();
  }

  return {
    play() {
      if (bitmap || dead) return;
      prepare();
      startedAt = seenAt = performance.now();
      nextFrame();
    },
    finish() {
      if (closing || dead) return;
      if (!bitmap) prepare();
      for (const id of order) filled[id] = 1;
      painted = order.length;
      closing = true;
      renderer.touchAll();
      bitmap.invalidate();
      nextFrame();
    },
    redraw() {
      if (!bitmap || dead) return;
      renderer.refresh();
      bitmap.invalidate();
      opening = true;
      nextFrame();
    },
    destroy() {
      dead = true;
      cancelAnimationFrame(frame);
      frame = 0;
    },
  };
}
