/**
 * Label map in, Puzzle out (SPEC section 6.2). Pure, synchronous, no DOM.
 *
 * trace.js walks the pixel borders, smooth.js straightens the staircase, fit.js picks control
 * points, labels.js places the numbers. arcs.js decides how each arc is drawn. This file runs
 * them in order and makes sure of the promises that involve more than one arc: nothing crosses,
 * and every piece keeps its area.
 */
import { OUTSIDE, flattenPoints, regionStats } from '../core/puzzle.js';
import { FLAT_ERROR, findCrossings } from '../core/puzzle-deep.js';
import { ArcBook, EXACT } from './vec/arcs.js';
import { doubledCurveArea } from './vec/fit.js';
import { placeLabels } from './vec/labels.js';
import { chainRings, traceArcs } from './vec/trace.js';

/**
 * @param {import('../core/puzzle.js').Segmentation} seg
 * @param {import('../core/puzzle.js').LevelConfig} level
 * @param {function(number, string): void} [onProgress] fraction done, and 'trace', 'simplify' or
 *   'labels'
 * @returns {import('../core/puzzle.js').Puzzle}
 */
export function vectorize(seg, level, onProgress = () => {}) {
  const { width, height, labels, regionCount, palette, regionColor } = seg;
  onProgress(0, 'trace');
  const trace = traceArcs(seg);
  const rings = chainRings(trace, regionCount);
  const { area, bbox } = regionStats(seg);

  onProgress(0.25, 'simplify');
  const book = new ArcBook(trace, level, width, height);
  book.smoothAll();
  onProgress(0.4, 'simplify');
  book.fitAll();
  onProgress(0.6, 'simplify');
  settleConflicts(book, area, width, height);
  const { arcPoints, arcOffsets } = book.pack();

  onProgress(0.8, 'labels');
  const { labelX, labelY, labelR } = placeLabels(seg, area);
  onProgress(1, 'labels');

  return {
    version: 1,
    level: level.id,
    width,
    height,
    labels,
    regionCount,
    palette,
    regionColor,
    colorCount: palette.length / 3,
    regionArea: area,
    regionBBox: bbox,
    labelX,
    labelY,
    labelR,
    arcPoints,
    arcOffsets,
    arcA: trace.arcA,
    arcB: trace.arcB,
    arcClosed: trace.closed,
    ringArcs: rings.ringArcs,
    ringOffsets: rings.ringOffsets,
    regionRings: rings.regionRings,
  };
}

/**
 * Redraw arcs more carefully until none cross and all pieces have about their pixel area. Each
 * round moves the arcs at fault one step closer to their pixel outline, which is always right,
 * so this ends.
 */
function settleConflicts(book, area, width, height) {
  const { trace, rung } = book;
  const count = trace.arcCount;
  const dirty = new Uint8Array(count).fill(1);
  let nearby = Uint32Array.from({ length: count }, (_, a) => a);
  for (;;) {
    const redo = piecesOffArea(book, area);
    const { pts, offsets } = flattenArcs(book, nearby);
    const marks = Uint8Array.from(nearby, (a) => dirty[a]);
    for (const hit of findCrossings(pts, offsets, width, height, { dirty: marks })) {
      const a = nearby[hit.a];
      const b = nearby[hit.b];
      // The rougher of the two gives way; equals both do.
      if (rung[a] <= rung[b]) redo[a] = 1;
      if (rung[b] <= rung[a]) redo[b] = 1;
    }
    dirty.fill(0);
    let changed = false;
    for (let a = 0; a < count; a++) {
      if (redo[a] && rung[a] < EXACT) {
        book.refit(a);
        dirty[a] = 1;
        changed = true;
      }
    }
    if (!changed) return;
    nearby = arcsNear(trace, dirty, width, height);
  }
}

/** Arcs that could touch a redrawn one: those in the same large grid squares. */
function arcsNear({ arcCount, x, y, offsets }, dirty, width, height) {
  const cell = 32;
  const cols = Math.floor(width / cell) + 1;
  const marked = new Uint8Array(cols * (Math.floor(height / cell) + 1));
  /** Visit the squares an arc passes, with some to spare for how far curves may stray. */
  const squares = (a, visit) => {
    for (let i = offsets[a]; i < offsets[a + 1]; i++) {
      const c1 = Math.floor(Math.min(width, x[i] + 2) / cell);
      const r1 = Math.floor(Math.min(height, y[i] + 2) / cell);
      for (let r = Math.floor(Math.max(0, y[i] - 2) / cell); r <= r1; r++) {
        for (let c = Math.floor(Math.max(0, x[i] - 2) / cell); c <= c1; c++) {
          if (visit(r * cols + c)) return true;
        }
      }
    }
    return false;
  };
  for (let a = 0; a < arcCount; a++) {
    if (dirty[a]) squares(a, (s) => { marked[s] = 1; return false; });
  }
  const near = [];
  for (let a = 0; a < arcCount; a++) {
    if (dirty[a] || squares(a, (s) => marked[s] === 1)) near.push(a);
  }
  return Uint32Array.from(near);
}

function flattenArcs({ trace, points, start, length }, arcs) {
  const out = [];
  const offsets = new Uint32Array(arcs.length + 1);
  for (let i = 0; i < arcs.length; i++) {
    const a = arcs[i];
    flattenPoints(points, start[a], start[a] + length[a], trace.closed[a] === 1, out, FLAT_ERROR);
    offsets[i + 1] = out.length / 2;
  }
  return { pts: Float64Array.from(out), offsets };
}

/**
 * Mark the arcs to blame for every piece whose drawn area is too far from its pixel count. In
 * practice these are straight lines, which ignore the fraction of a pixel by which the
 * staircase lies to one side of them.
 */
function piecesOffArea({ trace, points, start, length, target }, area) {
  const { arcA, arcB, arcCount, closed } = trace;
  const pieceError = new Float64Array(area.length); // drawn minus wanted
  const arcError = new Float64Array(arcCount);
  let x = new Float64Array(4096);
  let y = new Float64Array(4096);
  for (let a = 0; a < arcCount; a++) {
    const n = length[a];
    if (n > x.length) {
      x = new Float64Array(n * 2);
      y = new Float64Array(n * 2);
    }
    for (let i = 0; i < n; i++) {
      x[i] = points[(start[a] + i) * 2];
      y[i] = points[(start[a] + i) * 2 + 1];
    }
    arcError[a] = (doubledCurveArea(x, y, 0, n, closed[a] === 1) - target[a]) / 2;
    pieceError[arcA[a]] += arcError[a];
    if (arcB[a] !== OUTSIDE) pieceError[arcB[a]] -= arcError[a];
  }
  // A little inside the limits of SPEC 6.2 that hold for 99% of pieces. Arcs with a small share
  // in the error keep their looks. On pieces of a few pixels 1.7 px would be most of the piece.
  const limit = Float64Array.from(area, (n) => Math.max(Math.min(1.7, 0.3 * n), 0.05 * n));
  const toBlame = (id, share) => id !== OUTSIDE
    && Math.abs(pieceError[id]) > limit[id]
    && share > Math.min(0.4, 0.15 * Math.abs(pieceError[id]));
  const redo = new Uint8Array(arcCount);
  for (let a = 0; a < arcCount; a++) {
    const e = arcError[a];
    if (toBlame(arcA[a], pieceError[arcA[a]] > 0 ? e : -e)
      || toBlame(arcB[a], pieceError[arcB[a]] > 0 ? -e : e)) redo[a] = 1;
  }
  return redo;
}
