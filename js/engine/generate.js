/**
 * Photo in, Puzzle out (SPEC 6 and 6.3). Synchronous and pure: runs in the app's worker and in
 * Node.
 */
import { ENGINE_SEGMENT_SHARE, MIN_PIECE_RADIUS } from '../config.js';
import { validateSegmentation } from '../core/puzzle.js';
import { stubSegment } from '../core/stub-engine.js';
import { focusWeights } from './focus.js';
import { segment } from './segment.js';
import { vectorize } from './vectorize.js';

/**
 * Cut a working image into pieces and draw their outlines.
 * @param {import('../core/puzzle.js').RGBAImage} image at the level's working size; not changed
 * @param {import('../core/puzzle.js').LevelConfig} level
 * @param {(fraction: number, stage: string) => void} [onProgress] one number that starts at 0,
 *   never falls and ends at 1; the stage is 'segment', 'trace', 'simplify' or 'labels', in that
 *   order
 * @param {Object} [options]
 * @param {import('./focus.js').Focus | null} [options.focus] the "Keep this sharp" spot
 * @param {boolean} [options.stub=false] use the quick stub segmenter
 * @param {{segment?: Function, vectorize?: Function}} [options.parts] FOR TESTS ONLY: other
 *   halves in place of the app's own. Nothing under app/ passes it.
 * @returns {import('../core/puzzle.js').Puzzle}
 * @throws {Error} when the segmenter's result cannot be drawn
 */
export function generatePuzzle(image, level, onProgress = () => {}, { focus = null, stub = false, parts = {} } = {}) {
  const { width, height, data } = image;
  if (!(width > 0 && height > 0 && data?.length === width * height * 4)) {
    throw new TypeError(`The image has ${data?.length} bytes for ${width} x ${height} pixels`);
  }

  let reached = 0;
  /** Maps a step's own 0..1 onto its part of the bar, and keeps a careless step from going back. */
  const report = (fraction, from, share, stage) => {
    if (fraction >= 0) reached = Math.min(1, Math.max(reached, from + share * Math.min(1, fraction)));
    onProgress(reached, stage);
  };
  const segmenting = (fraction) => report(fraction, 0, ENGINE_SEGMENT_SHARE, 'segment');

  segmenting(0);
  let seg;
  if (stub) {
    seg = stubSegment(image, level);
  } else {
    const weight = focus ? focusWeights(width, height, focus) : null;
    seg = (parts.segment ?? segment)(image, level, segmenting, { weight });
  }
  segmenting(1);
  checkSegmentation(seg, image, level);
  return (parts.vectorize ?? vectorize)(seg, level, (fraction, stage) => {
    report(fraction, ENGINE_SEGMENT_SHARE, 1 - ENGINE_SEGMENT_SHARE, stage);
  });
}

/**
 * The preconditions of `vectorize` (SPEC 6.2). It would not notice a breach: it would return a
 * puzzle with broken outlines.
 */
function checkSegmentation(seg, image, level) {
  const { ok, errors } = validateSegmentation(seg, { level });
  if (!ok) throw new Error(`The segmentation is not valid: ${errors.join('; ')}`);
  if (seg.width !== image.width || seg.height !== image.height) {
    throw new Error(`The segmentation is ${seg.width} x ${seg.height}, the image ${image.width} x ${image.height}`);
  }
  const thin = thinPieces(seg);
  if (thin.length > 0) {
    throw new Error(`${thin.length} of ${seg.regionCount} pieces are too thin to draw (inscribed radius under `
      + `${MIN_PIECE_RADIUS} px, no full block of 3 by 3 pixels), the first is piece ${thin[0]}`);
  }
}

/**
 * Pieces with an inscribed radius (SPEC 5) under MIN_PIECE_RADIUS. A radius of 1.5 px or more is
 * the same as holding a full block of 3 x 3 of one's own pixels, which one pass can settle; a
 * distance map takes many times as long. Another MIN_PIECE_RADIUS needs another test here.
 * @param {import('../core/puzzle.js').Segmentation} seg a valid one
 * @returns {number[]} piece ids, ascending
 */
export function thinPieces({ width, height, labels, regionCount }) {
  const sound = new Uint8Array(regionCount);
  /** Per column: how many pixels of one piece end at this row, counted up to 3. */
  const tall = new Uint8Array(width);
  for (let y = 0, p = 0; y < height; y++) {
    let wide = 0; // columns to the left, this one included, that are 3 tall in the same piece
    for (let x = 0; x < width; x++, p++) {
      const id = labels[p];
      if (y === 0 || labels[p - width] !== id) tall[x] = 1;
      else if (tall[x] < 3) tall[x]++;
      if (tall[x] < 3) wide = 0;
      else wide = wide > 0 && labels[p - 1] === id ? wide + 1 : 1;
      if (wide >= 3) sound[id] = 1;
    }
  }
  const thin = [];
  for (let id = 0; id < regionCount; id++) if (!sound[id]) thin.push(id);
  return thin;
}

/**
 * Resize an opaque image: averages when it shrinks, blends when it grows. Used for previews in
 * the worker, where a canvas cannot be relied on.
 * @param {import('../core/puzzle.js').RGBAImage} image
 * @param {number} toWidth
 * @param {number} toHeight
 * @returns {import('../core/puzzle.js').RGBAImage} a new image, or the same one if the size fits
 */
export function scaleImage(image, toWidth, toHeight) {
  const { width, height, data } = image;
  if (width === toWidth && height === toHeight) return image;
  const across = tentWeights(width, toWidth);
  const down = tentWeights(height, toHeight);

  const rows = new Float32Array(toWidth * height * 3);
  for (let y = 0, o = 0; y < height; y++) {
    for (let x = 0; x < toWidth; x++, o += 3) {
      let i = (y * width + across.first[x]) * 4;
      for (let k = across.start[x]; k < across.start[x + 1]; k++, i += 4) {
        const w = across.weight[k];
        rows[o] += w * data[i];
        rows[o + 1] += w * data[i + 1];
        rows[o + 2] += w * data[i + 2];
      }
    }
  }

  const out = new Uint8ClampedArray(toWidth * toHeight * 4).fill(255);
  const line = new Float32Array(toWidth * 3);
  for (let y = 0, o = 0; y < toHeight; y++) {
    line.fill(0);
    let i = down.first[y] * line.length;
    for (let k = down.start[y]; k < down.start[y + 1]; k++) {
      const w = down.weight[k];
      for (let c = 0; c < line.length; c++) line[c] += w * rows[i++];
    }
    for (let c = 0; c < line.length; c += 3, o += 4) {
      out[o] = line[c];
      out[o + 1] = line[c + 1];
      out[o + 2] = line[c + 2];
    }
  }
  return { width: toWidth, height: toHeight, data: out };
}

/** For each new pixel along one axis: the first old pixel it draws on, and the share of each. */
function tentWeights(from, to) {
  const step = from / to;
  const reach = Math.max(1, step);
  const first = new Int32Array(to);
  const start = new Int32Array(to + 1);
  const weight = [];
  for (let i = 0; i < to; i++) {
    const centre = (i + 0.5) * step;
    const lo = Math.max(0, Math.ceil(centre - reach - 0.5));
    const hi = Math.min(from - 1, Math.floor(centre + reach - 0.5));
    let sum = 0;
    for (let j = lo; j <= hi; j++) sum += 1 - Math.abs(j + 0.5 - centre) / reach;
    for (let j = lo; j <= hi; j++) weight.push((1 - Math.abs(j + 0.5 - centre) / reach) / sum);
    first[i] = lo;
    start[i + 1] = weight.length;
  }
  return { first, start, weight: Float64Array.from(weight) };
}
