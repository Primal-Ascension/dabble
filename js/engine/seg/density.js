/**
 * The weight map of SPEC 6.1: more pieces where the painter asks for them, fewer elsewhere, and
 * the same number in all.
 *
 * A join in a heavy place is made dearer by gain(weight), so the cheapest-first joining leaves
 * more pieces there and no seam between the two parts. How much dearer it must be depends on the
 * picture, so it is tried out: the picture is first cut without weights, which tells how many
 * pieces the heavy place gets by itself, and then joined with several exponents until that place
 * has its share.
 */
import { PieceGraph, touchingPairs } from './merge.js';

/** The rest of the picture keeps at least this share of its pieces, however large the spot. */
const REST_MIN = 0.3;
/** Weights fade from the usual density to their own over this much weight above 1. */
const FADE = 0.5;
/** Pixels from this share of the way between 1 and the peak on count as the heavy place. */
const CORE = 0.9;
/** Trials of the last joining: where they start, where they end, and what is close enough. */
const FIRST_EXPONENT = 1.5;
const MAX_EXPONENT = 12;
const TRIALS = 7;
const CLOSE = 0.03;

/**
 * Check a weight map and make it ready.
 * @param {Float32Array | null} weight one value per pixel
 * @returns {{plane: Float32Array, peak: number} | null} null when it asks for nothing: no map, or
 *   the same weight everywhere
 */
export function readWeight(weight, width, height) {
  if (!weight) return null;
  if (weight.length !== width * height) {
    throw new RangeError(`The weight map has ${weight.length} values for ${width} x ${height} pixels`);
  }
  let low = Infinity;
  let peak = 1;
  for (let p = 0; p < weight.length; p++) {
    const w = weight[p] > 1 ? weight[p] : 1;
    if (w < low) low = w;
    if (w > peak) peak = w;
  }
  if (!Number.isFinite(peak)) throw new RangeError('The weight map holds a value that is not finite');
  if (peak === low) return null;
  return { plane: weight, peak };
}

/**
 * Mean weight per label, how many of its pixels lie in the heavy place, and how many labels do:
 * one that is only partly in it counts for that part.
 */
export function labelWeights({ plane, peak }, labels, count) {
  const from = 1 + CORE * (peak - 1);
  const mean = new Float64Array(count);
  const core = new Float64Array(count);
  const area = new Float64Array(count);
  for (let p = 0; p < labels.length; p++) {
    const id = labels[p];
    const w = plane[p];
    mean[id] += w > 1 ? w : 1;
    if (w >= from) core[id]++;
    area[id]++;
  }
  let pieces = 0;
  for (let i = 0; i < count; i++) {
    mean[i] /= area[i];
    pieces += core[i] / area[i];
  }
  return { mean, core, pieces };
}

/**
 * How many times its usual number of pieces each weight gets, so that the sum is the target. A
 * weight of 1 gives up what the others gain; if that is not enough, all weights are toned down.
 * @param {Float64Array | number[]} weights mean weight of every piece of the picture without weights
 * @returns {(weight: number) => number}
 */
export function shares(weights, target) {
  let spare = 0; // what weight 1 can give, per unit of giving
  let extra = 0; // what the weights ask for on top of their usual number
  for (const w of weights) {
    spare += Math.max(0, 1 - (w - 1) / FADE);
    extra += w - 1;
  }
  const over = weights.length + extra - target;
  const give = spare > 0 ? Math.min(1 - REST_MIN, Math.max(0, over / spare)) : 0;
  const tone = extra > 0 ? Math.min(1, Math.max(0, (target - weights.length + give * spare) / extra)) : 0;
  return (w) => 1 + (w - 1) * tone - give * Math.max(0, 1 - (w - 1) / FADE);
}

/** Pieces of a joined graph that lie in the heavy place; one partly in it counts for that part. */
function coreCount({ count, parent, core, area }) {
  let sum = 0;
  for (let i = 0; i < count; i++) if (parent[i] === i) sum += core[i] / area[i];
  return sum;
}

/** Gain for the first, rough joining: generous, because the last joining sets the share. */
export const roughGain = (w) => w * w;

/**
 * Join sound pieces to the target with the weights obeyed as far as there are pieces to keep.
 * @param {Object} input what PieceGraph takes, with `weights` from labelWeights
 * @param {number} target
 * @param {{peak: number, usual: {mean: Float64Array, pieces: number}}} heavy the largest weight,
 *   and labelWeights of the pieces the picture gets without weights
 * @param {(share: number) => void} onStep called after every trial
 * @returns {PieceGraph} joined down to the target
 */
export function joinByWeight(input, target, { peak, usual }, onStep) {
  const { labels, width, height, count, tune } = input;
  const pairs = touchingPairs(labels, width, height, count);
  let trials = 0;
  const attempt = (gain) => {
    const graph = new PieceGraph({
      ...input,
      mean: input.mean.slice(), area: input.area.slice(), radius: input.radius.slice(),
      pairs: { u: pairs.u.slice(), v: pairs.v.slice(), len: pairs.len.slice() },
      weights: { mean: input.weights.mean.slice(), core: input.weights.core.slice() },
      tune: { ...tune, gain },
    });
    graph.joinDownTo(target);
    onStep(Math.min(1, ++trials / TRIALS));
    return graph;
  };

  const share = shares(usual.mean, target);
  const rest = share(1);
  const wanted = usual.pieces * share(peak);
  let best = null;
  let miss = Infinity;
  // The count rises with the exponent, but not perfectly evenly, so the closest trial is kept
  // rather than the last one. Exponent 0 is the picture without weights.
  let low = { exponent: 0, pieces: usual.pieces };
  let high = null;
  let exponent = FIRST_EXPONENT;
  for (let i = 0; i < TRIALS && miss > Math.max(0.5, wanted * CLOSE); i++) {
    const graph = attempt((w) => Math.pow(share(w) / rest, exponent));
    const pieces = coreCount(graph);
    if (Math.abs(pieces - wanted) < miss) {
      miss = Math.abs(pieces - wanted);
      best = graph;
    }
    if (pieces < wanted) low = { exponent, pieces };
    else high = { exponent, pieces };
    if (high) {
      // On the straight line between the two, but never so near to one that nothing is learnt.
      const at = (wanted - low.pieces) / (high.pieces - low.pieces);
      exponent = low.exponent + (high.exponent - low.exponent) * Math.min(0.9, Math.max(0.1, at));
    } else if (exponent >= MAX_EXPONENT) break;
    else exponent = Math.min(MAX_EXPONENT, exponent * 2);
  }
  return best;
}
