/**
 * The segmenter (SPEC 6.1): "palette first, on superpixels", the winner of the tournament.
 *
 * photo -> superpixels -> palette from their colours -> superpixels joined into pieces by how
 * little each join spoils the painting -> thin pieces dissolved, borders smoothed -> joined to
 * the exact count -> final smoothing that can neither cut nor thin a piece -> paints refitted.
 */
import { averageColors, blurPlane, buildAtoms, halvePlane } from './seg/atoms.js';
import { paintPieces, typicalColors } from './seg/coloring.js';
import { joinByWeight, labelWeights, readWeight, roughGain } from './seg/density.js';
import { pieceDepths, relabelComponents } from './seg/grid.js';
import { PieceGraph, touchingPairs } from './seg/merge.js';
import { choosePalette } from './seg/palette.js';
import { lockHearts, smoothBorders } from './seg/smooth.js';
import { colorPlanes } from './seg/space.js';

/**
 * Settings per level. With `half` the pieces are formed on a half-size copy: at the simple levels
 * that costs nothing, and gives calmer outlines in a quarter of the time.
 *
 * atomArea: pixels per patch, of whichever copy is used. blur: passes over the photo first.
 * softness: higher gives rounder patches. first: pieces kept before smoothing, times the target.
 * flat: higher spends more pieces on calm areas. tone: weight of light and shade within a paint.
 * shape: dislike of straggly joins. small: protection of small contrasting pieces. minGap: closest
 * two paints. pull: how firmly colour holds a border against smoothing. variety: colour error
 * accepted so that neighbours differ. power: how much area counts in the palette. finish: final
 * smoothing passes, done twice.
 */
export const SETTINGS = {
  easy: { half: true, atomArea: 50, blur: 3, softness: 0.10, first: 2.2, flat: 0.006, tone: 0.5, shape: 0.7, small: 0.36, minGap: 0.045, pull: 1.2, variety: 0.003, power: 0.6, finish: 5 },
  medium: { half: true, atomArea: 36, blur: 1, softness: 0.10, first: 2.0, flat: 0.008, tone: 0.5, shape: 0.6, small: 0.30, minGap: 0.036, pull: 1.6, variety: 0.003, power: 0.62, finish: 4 },
  hard: { half: false, atomArea: 105, blur: 2, softness: 0.10, first: 1.8, flat: 0.010, tone: 0.6, shape: 0.5, small: 0.25, minGap: 0.030, pull: 2.2, variety: 0.003, power: 0.68, finish: 3 },
  ultra: { half: false, atomArea: 80, blur: 1, softness: 0.10, first: 1.6, flat: 0.009, tone: 0.7, shape: 0.45, small: 0.2, minGap: 0.026, pull: 2.6, variety: 0.003, power: 0.74, finish: 3 },
  insane: { half: false, atomArea: 60, blur: 1, softness: 0.10, first: 1.4, flat: 0.010, tone: 0.8, shape: 0.4, small: 0.15, minGap: 0.023, pull: 3.0, variety: 0.003, power: 0.8, finish: 3 },
};

/** Depth kept above the level's minRadius, so other ways of measuring agree it is met. */
const RADIUS_MARGIN = 0.3;

/**
 * In a heavy place patches shrink with the weight, but not below this many times minRadius
 * squared (a disc of that radius has 3.1): smaller ones are too thin to stand alone, and after
 * smoothing fewer sound pieces are left, not more.
 */
const FINE_ATOM = 7;

/**
 * With weights, this many times more pieces are kept before smoothing, on top of what the weights
 * ask for. Small pieces do not all survive smoothing, and the final joining can only take away.
 */
const HEAVY_FIRST = 1.5;

const PLANES = ['L', 'A', 'B'];

/** Replace node ids by piece ids. */
function applyPieces(labels, map) {
  for (let p = 0; p < labels.length; p++) labels[p] = map[labels[p]];
}

/** Blow a half-size label map up to full size; an odd last row or column repeats its neighbour. */
function doubleLabels(small, sw, sh, width, height) {
  const out = new Int32Array(width * height);
  for (let y = 0, p = 0; y < height; y++) {
    const line = Math.min(sh - 1, y >> 1) * sw;
    for (let x = 0; x < width; x++, p++) out[p] = small[line + Math.min(sw - 1, x >> 1)];
  }
  return out;
}

/** The paint each piece currently wears, 3 per piece. */
function paintOf(graph, roots) {
  const paint = new Float32Array(roots.length * 3);
  roots.forEach((r, i) => {
    for (let j = 0; j < 3; j++) paint[i * 3 + j] = graph.pal[graph.color[r] * 3 + j];
  });
  return paint;
}

/**
 * Halfway between a piece's paint and its own mean, so that borders between two pieces of one
 * colour still follow the photo.
 */
function guideColors(graph, roots) {
  const paint = paintOf(graph, roots);
  roots.forEach((r, i) => {
    for (let j = 0; j < 3; j++) paint[i * 3 + j] = 0.5 * (paint[i * 3 + j] + graph.mean[r * 3 + j]);
  });
  return paint;
}

/** Dissolve thin pieces until every one is deep enough. Depths are remeasured in between. */
function clearThin(graph, labels, width, height, onStep) {
  const { minRadius } = graph.tune;
  for (let round = 0; ; round++) {
    onStep(1 - 1 / (1 + round));
    const { map, roots } = graph.pieces();
    const lab = new Int32Array(labels.length);
    for (let p = 0; p < labels.length; p++) lab[p] = map[labels[p]];
    const { radius } = pieceDepths(lab, width, height, roots.length, minRadius);
    let thin = 0;
    roots.forEach((r, i) => {
      graph.radius[r] = radius[i];
      if (radius[i] < minRadius) thin++;
    });
    if (thin === 0 || graph.alive === 1) return;
    graph.dissolveThin();
  }
}

/**
 * Split a working image into numbered pieces.
 * @param {import('../core/puzzle.js').RGBAImage} image already at the working size; not changed
 * @param {import('../core/puzzle.js').LevelConfig} level
 * @param {(fraction: number, phrase: string) => void} [report] progress from 0 to 1, never falling,
 *   at least once for every tenth of the work
 * @param {{weight?: Float32Array | null}} [options] one value per pixel: how many times denser
 *   than usual the pieces should be there. The count stays the same, so the rest gets fewer
 * @returns {import('../core/puzzle.js').Segmentation}
 */
export function segment(image, level, report = () => {}, { weight = null } = {}) {
  // A second try repeats stages; the bar must not run backwards.
  let furthest = 0;
  const onProgress = (fraction, phrase) => {
    furthest = Math.max(furthest, fraction);
    report(furthest, phrase);
  };
  /** Gives a stage its own part of the bar, to be filled by shares from 0 to 1. */
  const part = (from, to, phrase) => (share = 0) => onProgress(from + (to - from) * share, phrase);

  const { width, height } = image;
  const own = SETTINGS[level.id] || SETTINGS.hard;
  // Half of next to nothing is nothing. Only the preview of a sliver is ever this small.
  const set = Math.min(width, height) < 8 ? { ...own, half: false } : own;
  onProgress(0, 'Looking at colors');
  const planes = colorPlanes(image);
  const softening = part(0.08, 0.14, 'Softening');
  softening();
  const heavy = readWeight(weight, width, height);
  let coarse = planes;
  let coarseHeavy = heavy;
  let cw = width;
  let ch = height;
  if (set.half) {
    coarse = {};
    for (const k of PLANES) coarse[k] = halvePlane(planes[k], width, height);
    cw = width >> 1;
    ch = height >> 1;
    if (heavy) coarseHeavy = { ...heavy, plane: halvePlane(heavy.plane, width, height) };
  }
  for (let i = 0; i < set.blur; i++) {
    softening(i / set.blur);
    for (const k of PLANES) blurPlane(coarse[k], cw, ch);
  }
  if (set.half) for (const k of PLANES) blurPlane(planes[k], width, height);

  let built;
  if (heavy) {
    // What the picture gets without weights is the measure of what it gets with them.
    const plain = formPieces(coarse, cw, ch, level, set, null, squeezed(part, 0.14, 0.42));
    const usual = labelWeights(coarseHeavy, plain.labels, plain.roots.length);
    built = formPieces(coarse, cw, ch, level, set, { ...coarseHeavy, usual }, squeezed(part, 0.42, 0.75));
  } else built = formPieces(coarse, cw, ch, level, set, null, part);
  const { graph, pal, roots } = built;
  let { labels } = built;
  if (set.half) labels = doubleLabels(labels, cw, ch, width, height);
  onProgress(0.75, 'Smoothing outlines');

  const count = roots.length;
  const { radius, centre } = pieceDepths(labels, width, height, count, level.minRadius + 1);
  const locked = lockHearts(centre, radius, width, height, level.minRadius + RADIUS_MARGIN);
  const paint = guideColors(graph, roots);
  const finish = { passes: set.finish, locked, keepWhole: true };
  smoothBorders(labels, planes, width, height, paint, { ...finish, pull: set.pull, onStep: part(0.78, 0.86, 'Smoothing outlines') });
  smoothBorders(labels, planes, width, height, paint, { ...finish, pull: set.pull * 0.6, onStep: part(0.86, 0.93, 'Smoothing outlines') });
  onProgress(0.93, 'Mixing paints');

  const { color, area } = typicalColors(planes, labels, count, paintOf(graph, roots));
  if (heavy) weigh(area, labelWeights(heavy, labels, count).mean);
  onProgress(0.96, 'Mixing paints');
  const { palette, regionColor } = paintPieces(color, area, pal, { colors: level.colors, minGap: set.minGap, power: set.power },
    touchingPairs(labels, width, height, count), set.variety);
  const ids = new Uint16Array(labels.length);
  ids.set(labels);
  onProgress(1, 'Done');
  return { width, height, labels: ids, regionCount: count, palette, regionColor };
}

/** formPieces fills the bar from 0.14 to 0.75. This gives it a shorter stretch instead. */
function squeezed(part, low, high) {
  const at = (fraction) => low + (high - low) * (fraction - 0.14) / (0.75 - 0.14);
  return (from, to, phrase) => part(at(from), at(to), phrase);
}

/**
 * From the softened photo to exactly the wanted number of sound pieces (fewer only if the picture
 * has no room for them).
 * @returns {{labels: Int32Array, graph: PieceGraph, roots: number[], pal: Float64Array}} labels
 *   are piece numbers, and roots the graph's node for each
 */
function formPieces(planes, width, height, level, set, heavy, part) {
  // Thin lines and busy texture dissolve into too few pieces. Then try again: from more pieces if
  // the patches are sound, else from rounder patches too. The last try is close to a plain grid of
  // pebbles, none joined before thin ones are dropped, and always has enough.
  const target = level.targetRegions;
  let built = null;
  let patches = null;
  let { softness, first } = set;
  for (let attempt = 0; attempt < 4; attempt++) {
    if (patches === null) patches = findPatches(planes, width, height, level, set, softness, heavy, part);
    built = buildPieces(planes, width, height, level, set, patches, first, heavy, part);
    if (built.graph.alive >= target) break;
    first *= attempt === 2 ? 1000 : 2.5;
    if (patches.sound < target * 1.5 || attempt > 0) {
      softness *= 6;
      patches = null;
    }
  }
  const { labels, pal } = built;
  let { graph } = built;
  const counting = part(0.72, 0.75, 'Counting pieces');
  counting();
  if (heavy) graph = joinByWeight(soundPieces(graph, labels, heavy), target, heavy, counting);
  else graph.joinDownTo(target);
  const { map, roots } = graph.pieces();
  applyPieces(labels, map);
  return { labels, graph, roots, pal };
}

function averageOf(list) {
  return list.reduce((sum, v) => sum + v, 0) / list.length;
}

/** Areas times weights, in place: what a heavy place shows has more say in the paints as well. */
function weigh(area, weight) {
  for (let i = 0; i < area.length; i++) area[i] *= weight[i];
  return area;
}

/** A graph's present pieces as the input of a new graph. The labels are changed to match. */
function soundPieces(graph, labels, heavy) {
  const { width, height, pal, tune } = graph;
  const { map, roots } = graph.pieces();
  applyPieces(labels, map);
  return {
    labels, width, height, count: roots.length, pal, tune,
    mean: Float32Array.from({ length: roots.length * 3 }, (_, j) => graph.mean[roots[(j / 3) | 0] * 3 + j % 3]),
    area: Float64Array.from(roots, (r) => graph.area[r]),
    radius: Float32Array.from(roots, (r) => graph.radius[r]),
    weights: labelWeights(heavy, labels, roots.length),
  };
}

/** Superpixels and the palette chosen from their colours. */
function findPatches(planes, width, height, level, set, softness, heavy, part) {
  // Doubling the labels can move the deepest pixel centre off the true middle by 0.7 px.
  const minRadius = set.half ? (level.minRadius + RADIUS_MARGIN + 0.7) / 2 : level.minRadius + RADIUS_MARGIN;
  // Leave room for enough patches on small images.
  const atomArea = Math.min(set.atomArea, (width * height) / level.targetRegions / 1.5);
  const inside = heavy && ((p) => heavy.plane[p] > 0.5 * (1 + heavy.peak));
  const fine = heavy && { inside, area: Math.min(atomArea, Math.max(atomArea / heavy.peak, FINE_ATOM * minRadius * minRadius)) };
  const { labels, count } = buildAtoms(planes, width, height, atomArea, softness, 5, part(0.14, 0.34, 'Finding patches'), fine);
  part(0.34, 0.34, 'Choosing a palette')();
  const { mean, area } = averageColors(planes, labels, count);
  const weights = heavy && labelWeights(heavy, labels, count);
  const pal = choosePalette(mean, heavy ? weigh(area.slice(), weights.mean) : area, {
    colors: level.colors, minGap: set.minGap, power: set.power, noiseFloor: atomArea * 1.5,
  });
  const { radius } = pieceDepths(labels, width, height, count, minRadius);
  let sound = 0;
  for (const r of radius) if (r >= minRadius) sound++;
  return { labels, count, mean, area, radius, pal, sound, minRadius, weights };
}

/** From patches to a graph of sound pieces, normally still more than the target. */
function buildPieces(planes, width, height, level, set, patches, first, heavy, part) {
  const { pal, minRadius, weights } = patches;
  const tune = {
    minRadius, flat: set.flat, tone: set.tone, shape: set.shape, smallBoost: set.small, thin: 0.5,
    gain: roughGain,
  };
  const joining = part(0.42, 0.52, 'Joining patches');
  joining();
  // Copies, because joining changes them and another try may need the originals.
  const labels = patches.labels.slice();
  const { count } = patches;
  let graph = new PieceGraph({
    labels, width, height, count, pal, tune,
    mean: patches.mean.slice(), area: patches.area.slice(), radius: patches.radius.slice(),
    weights: heavy && { mean: weights.mean.slice(), core: weights.core.slice() },
  });
  let goal = Math.round(level.targetRegions * first);
  if (heavy) goal = Math.round(goal * HEAVY_FIRST * averageOf(heavy.usual.mean));
  graph.joinDownTo(goal, (alive) => joining((count - alive) / (count - goal)));

  // Free smoothing may cut necks; whatever falls off becomes a piece of its own or is absorbed.
  const { map, roots } = graph.pieces();
  applyPieces(labels, map);
  smoothBorders(labels, planes, width, height, guideColors(graph, roots),
    { passes: 3, pull: set.pull, keepWhole: false, onStep: part(0.52, 0.62, 'Rounding shapes') });
  const pieces = relabelComponents(labels, width, height, 3 * minRadius * minRadius);
  const dropping = part(0.62, 0.72, 'Dropping slivers');
  dropping();
  const { mean, area } = averageColors(planes, labels, pieces);
  const { radius } = pieceDepths(labels, width, height, pieces, minRadius);
  graph = new PieceGraph({ labels, width, height, count: pieces, mean, area, radius, pal, tune,
    weights: heavy && labelWeights(heavy, labels, pieces) });
  clearThin(graph, labels, width, height, dropping);
  return { graph, labels, pal };
}
