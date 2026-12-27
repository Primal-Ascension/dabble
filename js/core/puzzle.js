/**
 * The data contract shared by the engine, the paint view and the store (SPEC section 5).
 *
 * World coordinates are working-image pixels. Pixel (x, y) covers the square from (x, y) to
 * (x+1, y+1); its centre is (x+0.5, y+0.5).
 */

/**
 * @typedef {Object} RGBAImage sRGB, 4 bytes per pixel
 * @property {number} width
 * @property {number} height
 * @property {Uint8ClampedArray} data
 */

/**
 * @typedef {Object} LevelConfig One row of LEVELS in config.js
 * @property {string} id 'easy' | 'medium' | 'hard' | 'ultra' | 'insane'
 * @property {string} name
 * @property {number} targetRegions pieces to aim for
 * @property {number} colors most palette colours allowed
 * @property {number} workPixels approximate pixel count of the working image
 * @property {number} minRadius smallest allowed inscribed-circle radius of a piece, working pixels
 * @property {number} simplifyTol outline simplification tolerance, working pixels
 * @property {string} estimate how long it takes, for people
 * @property {string} tagline
 * @property {string} hue CSS colour of the level badge
 */

/**
 * @typedef {Object} Segmentation
 * @property {number} width
 * @property {number} height
 * @property {Uint16Array} labels width*height, region id per pixel, row-major
 * @property {number} regionCount N, 1..65534, ids are dense 0..N-1
 * @property {Uint8Array} palette K*3 sRGB bytes, K <= level.colors
 * @property {Uint8Array} regionColor N, palette index per region
 */

/**
 * @typedef {Object} PuzzleFields
 * @property {1} version
 * @property {string} level level id
 * @property {number} colorCount K
 * @property {Uint32Array} regionArea N, pixel count
 * @property {Uint16Array} regionBBox N*4: x0, y0, x1, y1 (x1, y1 exclusive)
 * @property {Float32Array} labelX N, where the number goes
 * @property {Float32Array} labelY N
 * @property {Float32Array} labelR N, radius of the largest circle centred there that stays inside the piece
 * @property {Float32Array} arcPoints x, y pairs: the control points of all arcs, for the curve that
 *   appendArc draws. They need not lie on the outline, except the two ends of an open arc, which are
 *   exact lattice corners. Each lies inside the image rectangle, its edges included. A point stored
 *   twice in a row is a sharp corner; the four corners of the image always are
 * @property {Uint32Array} arcOffsets A+1, in points. An open arc has at least 2 points, a closed one
 *   at least 3, doubled points counted twice
 * @property {Uint16Array} arcA A, the piece on the right of the arc as seen on screen, going from its
 *   first point to its last. Always a piece, never OUTSIDE
 * @property {Uint16Array} arcB A, the piece on the left of the arc, or OUTSIDE
 * @property {Uint8Array} arcClosed A, 1 for a closed loop with no junction on it. Its first point is not
 *   repeated at the end to close it; sharp corners are doubled points here too
 * @property {Int32Array} ringArcs signed arc refs: +(a+1) forward, -(a+1) reversed. A ring of piece r
 *   goes round with r on its right: + where arcA is r, - where arcB is r
 * @property {Uint32Array} ringOffsets R+1, into ringArcs
 * @property {Uint32Array} regionRings N+1, into the ring list. The outer boundary of a piece comes first
 *   and runs clockwise on screen; its holes follow and run the other way
 */

/** @typedef {Segmentation & PuzzleFields} Puzzle */

/**
 * Stands for "outside the image" in arcB, the only field that may hold it: arcA is always a piece.
 * Never a piece id.
 */
export const OUTSIDE = 0xffff;

const MAX_REGIONS = 65534;
const MAX_ERRORS = 20;

/** Collects error strings up to the cap, so a badly broken input cannot build a huge list. */
function errorList() {
  const errors = [];
  return {
    errors,
    add(message) {
      if (errors.length < MAX_ERRORS) errors.push(message);
    },
    full: () => errors.length >= MAX_ERRORS,
  };
}

// ---------------------------------------------------------------------------------------------
// Segmentation
// ---------------------------------------------------------------------------------------------

/**
 * Check a Segmentation against the contract. Never throws on bad data: it reports it.
 * Later checks that depend on an earlier one are skipped when that one fails.
 * @param {Segmentation} seg
 * @param {Object} [options]
 * @param {LevelConfig} [options.level] when given, the palette may have at most level.colors colours
 * @param {boolean} [options.checkConnectivity=true] check that every piece is one 4-connected component
 * @returns {{ok: boolean, errors: string[]}} at most 20 errors
 */
export function validateSegmentation(seg, { level, checkConnectivity = true } = {}) {
  if (level && !(level.colors >= 1)) {
    throw new TypeError('validateSegmentation: level must be a LevelConfig, not an id');
  }
  const list = errorList();
  const done = () => ({ ok: list.errors.length === 0, errors: list.errors });
  if (!seg || typeof seg !== 'object') {
    list.add('segmentation is missing');
    return done();
  }

  const { width, height, labels, regionCount, palette, regionColor } = seg;
  const sizeOk = Number.isInteger(width) && Number.isInteger(height) && width > 0 && height > 0;
  if (!sizeOk) list.add(`size ${width} x ${height} is not two positive integers`);

  const countOk = Number.isInteger(regionCount) && regionCount >= 1 && regionCount <= MAX_REGIONS;
  if (!countOk) list.add(`regionCount ${regionCount} is not an integer from 1 to ${MAX_REGIONS}`);

  if (!(labels instanceof Uint16Array)) {
    list.add('labels is not a Uint16Array');
  } else if (sizeOk && labels.length !== width * height) {
    list.add(`labels has ${labels.length} entries, expected ${width * height}`);
  } else if (sizeOk && countOk && checkLabels(labels, regionCount, list) && checkConnectivity) {
    checkConnected(labels, width, height, regionCount, list);
  }

  checkColors(palette, regionColor, countOk ? regionCount : -1, level, list);
  return done();
}

/** Every label in range and every id used. Returns whether all labels are in range. */
function checkLabels(labels, regionCount, list) {
  const used = new Uint8Array(OUTSIDE + 1);
  for (let p = 0; p < labels.length; p++) used[labels[p]] = 1;
  let inRange = true;
  for (let id = regionCount; id <= OUTSIDE; id++) {
    if (used[id]) {
      inRange = false;
      list.add(`label ${id} is out of range for ${regionCount} regions`);
    }
  }
  for (let id = 0; id < regionCount; id++) {
    if (!used[id]) list.add(`region ${id} has no pixels`);
  }
  return inRange;
}

/** Flood fill each component; a second component with the same id is a split region. */
function checkConnected(labels, width, height, regionCount, list) {
  const n = labels.length;
  const visited = new Uint8Array(n);
  const stack = new Int32Array(n); // each pixel is pushed at most once
  const components = new Uint8Array(regionCount); // 0, 1, or 2 for "split and already reported"
  const lastRow = n - width;

  for (let start = 0; start < n; start++) {
    if (visited[start]) continue;
    const id = labels[start];
    if (components[id] === 1) {
      const x = start % width;
      list.add(`region ${id} is split: a separate part starts at (${x}, ${(start - x) / width})`);
      if (list.full()) return;
    }
    if (components[id] < 2) components[id]++;

    let top = 0;
    stack[top++] = start;
    visited[start] = 1;
    while (top > 0) {
      const p = stack[--top];
      const x = p % width;
      if (x > 0 && !visited[p - 1] && labels[p - 1] === id) {
        visited[p - 1] = 1;
        stack[top++] = p - 1;
      }
      if (x < width - 1 && !visited[p + 1] && labels[p + 1] === id) {
        visited[p + 1] = 1;
        stack[top++] = p + 1;
      }
      if (p >= width && !visited[p - width] && labels[p - width] === id) {
        visited[p - width] = 1;
        stack[top++] = p - width;
      }
      if (p < lastRow && !visited[p + width] && labels[p + width] === id) {
        visited[p + width] = 1;
        stack[top++] = p + width;
      }
    }
  }
}

/** Palette and regionColor. `regionCount` is -1 when it is itself invalid. */
function checkColors(palette, regionColor, regionCount, level, list) {
  let k = 0;
  if (!(palette instanceof Uint8Array)) {
    list.add('palette is not a Uint8Array');
  } else if (palette.length === 0 || palette.length % 3 !== 0) {
    list.add(`palette has ${palette.length} bytes, expected 3 per colour and at least one colour`);
  } else {
    k = palette.length / 3;
    if (level && k > level.colors) {
      list.add(`palette has ${k} colours, the level allows ${level.colors}`);
    }
  }

  if (!(regionColor instanceof Uint8Array)) {
    list.add('regionColor is not a Uint8Array');
    return;
  }
  if (regionCount >= 0 && regionColor.length !== regionCount) {
    list.add(`regionColor has ${regionColor.length} entries, expected ${regionCount}`);
    return;
  }
  if (k === 0) return;

  const used = new Uint8Array(k);
  for (let id = 0; id < regionColor.length; id++) {
    const c = regionColor[id];
    if (c < k) used[c] = 1;
    else list.add(`region ${id} has colour ${c}, the palette has ${k}`);
  }
  for (let c = 0; c < k; c++) {
    if (!used[c]) list.add(`palette colour ${c} is not used by any region`);
  }
}

/**
 * Pixel count and bounding box of every region. Expects valid labels.
 * @param {Segmentation} seg
 * @returns {{area: Uint32Array, bbox: Uint16Array}} bbox is N*4: x0, y0, x1, y1 with x1, y1 exclusive
 */
export function regionStats(seg) {
  const { width, height, labels, regionCount } = seg;
  const area = new Uint32Array(regionCount);
  const bbox = new Uint16Array(regionCount * 4);
  for (let y = 0, p = 0; y < height; y++) {
    for (let x = 0; x < width; x++, p++) {
      const id = labels[p];
      const q = id * 4;
      if (area[id]++ === 0) {
        bbox[q] = x;
        bbox[q + 1] = y; // rows are scanned downwards, so the first row seen is the top
        bbox[q + 2] = x + 1;
      } else {
        if (x < bbox[q]) bbox[q] = x;
        if (x >= bbox[q + 2]) bbox[q + 2] = x + 1;
      }
      bbox[q + 3] = y + 1;
    }
  }
  return { area, bbox };
}

/**
 * CSS colour of a palette entry.
 * @param {Segmentation|Puzzle} puzzleOrSeg
 * @param {number} k palette index (the number shown to people is k + 1)
 * @returns {string} 'rgb(r,g,b)'
 */
export function colorCss(puzzleOrSeg, k) {
  const { palette } = puzzleOrSeg;
  const i = k * 3;
  return `rgb(${palette[i]},${palette[i + 1]},${palette[i + 2]})`;
}

// ---------------------------------------------------------------------------------------------
// Curves, the Puzzle validator and the saved form (SPEC section 5). The heavy half of the
// validator is in puzzle-deep.js.
// ---------------------------------------------------------------------------------------------

import { LEVELS } from '../config.js';
import { deepCheck } from './puzzle-deep.js';

const MAX_PUZZLE_ERRORS = 50;

// --- Curves ----------------------------------------------------------------------------------

/**
 * Append one arc's curve to a path, in the direction of the sign (SPEC section 5 rule 5). This
 * is the only definition of the curve, so neighbouring pieces always meet exactly.
 * @param {{moveTo: Function, lineTo: Function, quadraticCurveTo: Function}} path a Path2D, a
 *   canvas context, or a stand-in
 * @param {Puzzle} p
 * @param {number} signedRef +(a+1) for arc a forward, -(a+1) for reversed
 * @param {boolean} moveTo start a new subpath; otherwise the path must already be at the start
 */
export function appendArc(path, p, signedRef, moveTo) {
  const { arcPoints: pts } = p;
  const a = Math.abs(signedRef) - 1;
  const from = p.arcOffsets[a];
  const n = p.arcOffsets[a + 1] - from;
  const loop = p.arcClosed[a] === 1;
  const step = signedRef > 0 ? 2 : -2;
  const first = signedRef > 0 ? from * 2 : (from + n - 1) * 2;
  const last = first + (n - 1) * step;

  let i = first; // the control point in hand
  let count = n; // control points that bend the curve
  let x; // where the pen is
  let y;
  if (loop) {
    x = (pts[last] + pts[first]) / 2;
    y = (pts[last + 1] + pts[first + 1]) / 2;
    if (moveTo) path.moveTo(x, y);
  } else {
    x = pts[first];
    y = pts[first + 1];
    if (moveTo) path.moveTo(x, y);
    if (n > 2) {
      i += step;
      count = n - 2;
      x = (x + pts[i]) / 2;
      y = (y + pts[i + 1]) / 2;
      path.lineTo(x, y);
    } else {
      count = 0;
    }
  }
  for (let k = 0; k < count; k++, i += step) {
    const cx = pts[i];
    const cy = pts[i + 1];
    const next = i === last ? first : i + step;
    const mx = (cx + pts[next]) / 2;
    const my = (cy + pts[next + 1]) / 2;
    // At a sharp corner the control point is one end of the curve, which makes it a line.
    if ((cx === mx && cy === my) || (cx === x && cy === y)) {
      if (mx !== x || my !== y) path.lineTo(mx, my);
    } else {
      path.quadraticCurveTo(cx, cy, mx, my);
    }
    x = mx;
    y = my;
  }
  if (!loop) path.lineTo(pts[last], pts[last + 1]);
}

/**
 * Append the whole outline of a piece: every ring, each closed. Fill it with the even-odd rule.
 * @param {Puzzle} p
 * @param {number} regionId
 * @param {{moveTo: Function, lineTo: Function, quadraticCurveTo: Function, closePath: Function}} path
 */
export function buildRegionPath(p, regionId, path) {
  for (let r = p.regionRings[regionId]; r < p.regionRings[regionId + 1]; r++) {
    const from = p.ringOffsets[r];
    for (let i = from; i < p.ringOffsets[r + 1]; i++) appendArc(path, p, p.ringArcs[i], i === from);
    path.closePath();
  }
}

/**
 * Append a polyline that stays within maxError of an arc's drawn curve: x, y pairs from its
 * first point to its last. For a closed arc the polyline starts between its last and first control
 * points, and that point comes again at the end. Both directions give the same points.
 * @param {Puzzle} p
 * @param {number} signedRef
 * @param {number[]} out
 * @param {number} [maxError=0.1]
 * @returns {number} the new length of out
 */
export function flattenArc(p, signedRef, out, maxError = 0.1) {
  const a = Math.abs(signedRef) - 1;
  const at = out.length;
  flattenPoints(p.arcPoints, p.arcOffsets[a], p.arcOffsets[a + 1], p.arcClosed[a] === 1, out, maxError);
  if (signedRef < 0) {
    for (let i = at, j = out.length - 2; i < j; i += 2, j -= 2) {
      const x = out[i];
      const y = out[i + 1];
      out[i] = out[j];
      out[i + 1] = out[j + 1];
      out[j] = x;
      out[j + 1] = y;
    }
  }
  return out.length;
}

/**
 * flattenArc for control points that are not in a Puzzle yet.
 * @param {ArrayLike<number>} pts x, y pairs
 * @param {number} from first control point (not array index)
 * @param {number} to one past the last
 * @param {boolean} loop
 * @param {number[]} out
 * @param {number} maxError
 */
export function flattenPoints(pts, from, to, loop, out, maxError) {
  const first = from * 2;
  const last = to * 2 - 2;
  let i = first;
  let end = last;
  let x;
  let y;
  if (loop) {
    x = (pts[last] + pts[first]) / 2;
    y = (pts[last + 1] + pts[first + 1]) / 2;
    out.push(x, y);
    end = last + 2;
  } else {
    x = pts[first];
    y = pts[first + 1];
    out.push(x, y);
    if (last - first > 2) {
      i += 2;
      x = (x + pts[i]) / 2;
      y = (y + pts[i + 1]) / 2;
      out.push(x, y);
    } else {
      end = i;
    }
  }
  for (; i < end; i += 2) {
    const cx = pts[i];
    const cy = pts[i + 1];
    const next = i === last ? first : i + 2;
    const mx = (cx + pts[next]) / 2;
    const my = (cy + pts[next + 1]) / 2;
    if (!((cx === mx && cy === my) || (cx === x && cy === y))) {
      // A quadratic cut into n equal steps strays |a - 2c + b| / (4 n^2) from its chords.
      const dx = x - 2 * cx + mx;
      const dy = y - 2 * cy + my;
      const n = Math.ceil(Math.sqrt(Math.sqrt(dx * dx + dy * dy) / (4 * maxError)));
      for (let k = 1; k < n; k++) {
        const t = k / n;
        const u = 1 - t;
        out.push(u * u * x + 2 * u * t * cx + t * t * mx, u * u * y + 2 * u * t * cy + t * t * my);
      }
    }
    if (mx !== x || my !== y) out.push(mx, my);
    x = mx;
    y = my;
  }
  if (!loop) out.push(pts[last], pts[last + 1]);
}

// --- Validator ---------------------------------------------------------------------------------

/**
 * Check a Puzzle against the contract. Never throws on bad data: it reports it.
 * @param {Puzzle} p
 * @param {Object} [options]
 * @param {boolean} [options.deep=false] also check everything against the label map. Takes
 *   seconds on a large puzzle: for tests and tools. Without it the check is quick and
 *   guarantees that drawing and hit testing cannot run out of bounds.
 * @returns {{ok: boolean, errors: string[], stats: Object}} at most 50 errors
 */
export function validatePuzzle(p, { deep = false } = {}) {
  const errors = [];
  const list = {
    add(message) {
      if (errors.length < MAX_PUZZLE_ERRORS) errors.push(message);
    },
    full: () => errors.length >= MAX_PUZZLE_ERRORS,
  };
  const stats = {};
  if (!p || typeof p !== 'object') list.add('puzzle is missing');
  else if (checkShape(p, list)) {
    checkValues(p, list);
    countParts(p, stats);
    if (deep && errors.length === 0) {
      const level = LEVELS.find((l) => l.id === p.level);
      deepCheck(p, level, list, stats, { validateSegmentation, regionStats, flattenArc });
    }
  }
  return { ok: errors.length === 0, errors, stats };
}

/** Field name, type, and expected length from the counts. */
const FIELDS = [
  ['labels', Uint16Array, (c) => c.width * c.height],
  ['palette', Uint8Array, (c) => c.k * 3],
  ['regionColor', Uint8Array, (c) => c.n],
  ['regionArea', Uint32Array, (c) => c.n],
  ['regionBBox', Uint16Array, (c) => c.n * 4],
  ['labelX', Float32Array, (c) => c.n],
  ['labelY', Float32Array, (c) => c.n],
  ['labelR', Float32Array, (c) => c.n],
  ['arcPoints', Float32Array, (c) => c.points * 2],
  ['arcOffsets', Uint32Array, (c) => c.arcs + 1],
  ['arcA', Uint16Array, (c) => c.arcs],
  ['arcB', Uint16Array, (c) => c.arcs],
  ['arcClosed', Uint8Array, (c) => c.arcs],
  ['ringArcs', Int32Array, (c) => c.refs],
  ['ringOffsets', Uint32Array, (c) => c.rings + 1],
  ['regionRings', Uint32Array, (c) => c.n + 1],
];

/** The counts that fix the length of every array. */
function countsOf(p) {
  return {
    width: p.width,
    height: p.height,
    n: p.regionCount,
    k: p.colorCount,
    arcs: p.arcA.length,
    points: p.arcPoints.length / 2,
    refs: p.ringArcs.length,
    rings: p.ringOffsets.length - 1,
  };
}

/** Types, counts and lengths. Returns whether the values can be looked at safely. */
function checkShape(p, list) {
  let ok = true;
  const need = (condition, message) => {
    if (condition) return;
    ok = false;
    list.add(message);
  };
  const inRange = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;
  need(p.version === 1, `version ${p.version} is not supported`);
  need(LEVELS.some((l) => l.id === p.level), `level "${p.level}" is not known`);
  need(inRange(p.width, 1, 65535) && inRange(p.height, 1, 65535), `size ${p.width} x ${p.height} is not valid`);
  need(inRange(p.regionCount, 1, MAX_REGIONS), `regionCount ${p.regionCount} is not from 1 to ${MAX_REGIONS}`);
  need(inRange(p.colorCount, 1, 256), `colorCount ${p.colorCount} is not from 1 to 256`);
  for (const [name, Type] of FIELDS) need(p[name] instanceof Type, `${name} is not a ${Type.name}`);
  if (!ok) return false;

  const counts = countsOf(p);
  need(p.arcPoints.length % 2 === 0, 'arcPoints has half a point');
  need(counts.rings >= 0, 'ringOffsets is empty');
  for (const [name, , length] of FIELDS) {
    need(p[name].length === length(counts), `${name} has ${p[name].length} entries, expected ${length(counts)}`);
  }
  return ok;
}

/** Offsets that only grow by at least `least`, from 0 to `end`. */
function checkOffsets(name, offsets, end, least, list) {
  if (offsets[0] !== 0 || offsets[offsets.length - 1] !== end) {
    list.add(`${name} does not run from 0 to ${end}`);
  }
  for (let i = 1; i < offsets.length; i++) {
    if (offsets[i] < offsets[i - 1] + least) {
      list.add(`${name} grows by less than ${least} at entry ${i}`);
      if (list.full()) return;
    }
  }
}

/** Every number in range, so that no later code can read outside an array. */
function checkValues(p, list) {
  const { width, height, regionCount: n, colorCount, labels, arcClosed, arcOffsets } = p;
  let top = 0;
  for (let i = 0; i < labels.length; i++) if (labels[i] > top) top = labels[i];
  if (top >= n) list.add(`label ${top} is out of range for ${n} pieces`);

  for (let id = 0; id < n; id++) {
    const b = id * 4;
    if (p.regionColor[id] >= colorCount) list.add(`piece ${id} has colour ${p.regionColor[id]} of ${colorCount}`);
    if (p.regionArea[id] === 0) list.add(`piece ${id} has no area`);
    if (p.regionBBox[b] >= p.regionBBox[b + 2] || p.regionBBox[b + 1] >= p.regionBBox[b + 3]
      || p.regionBBox[b + 2] > width || p.regionBBox[b + 3] > height) list.add(`piece ${id} has a bad box`);
    if (!(p.labelX[id] >= 0 && p.labelX[id] <= width && p.labelY[id] >= 0 && p.labelY[id] <= height
      && p.labelR[id] > 0 && p.labelR[id] <= width)) list.add(`piece ${id} has a bad number position`);
  }

  const pts = p.arcPoints;
  for (let i = 0; i < pts.length; i += 2) {
    // Written so that NaN fails too.
    if (!(pts[i] >= 0 && pts[i] <= width && pts[i + 1] >= 0 && pts[i + 1] <= height)) {
      list.add(`arc point ${i / 2} (${pts[i]}, ${pts[i + 1]}) is outside the image`);
      if (list.full()) return;
    }
  }

  const arcs = arcClosed.length;
  checkOffsets('arcOffsets', arcOffsets, pts.length / 2, 2, list);
  checkOffsets('ringOffsets', p.ringOffsets, p.ringArcs.length, 1, list);
  checkOffsets('regionRings', p.regionRings, p.ringOffsets.length - 1, 1, list);
  for (let a = 0; a < arcs; a++) {
    if (p.arcA[a] >= n) list.add(`arc ${a} has piece ${p.arcA[a]} on its right`);
    if (p.arcB[a] >= n && p.arcB[a] !== OUTSIDE) list.add(`arc ${a} has piece ${p.arcB[a]} on its left`);
    if (p.arcA[a] === p.arcB[a]) list.add(`arc ${a} has piece ${p.arcA[a]} on both sides`);
    if (arcClosed[a] > 1) list.add(`arcClosed ${a} is ${arcClosed[a]}`);
    if (arcClosed[a] === 1 && arcOffsets[a + 1] - arcOffsets[a] < 3) list.add(`closed arc ${a} has under 3 points`);
  }
  for (let i = 0; i < p.ringArcs.length; i++) {
    const a = Math.abs(p.ringArcs[i]);
    if (a < 1 || a > arcs) list.add(`ring entry ${i} names arc ${p.ringArcs[i]} of ${arcs}`);
  }
}

/** Counts for reports. */
function countParts(p, stats) {
  const { arcPoints: pts, arcOffsets, arcClosed } = p;
  let closedArcs = 0;
  let sharpPoints = 0;
  let pixelArcs = 0;
  for (let a = 0; a < arcClosed.length; a++) {
    closedArcs += arcClosed[a];
    let sharp = 0;
    let onLattice = true;
    const from = arcOffsets[a];
    const to = Math.min(arcOffsets[a + 1], pts.length / 2);
    for (let i = from; i < to; i++) {
      const j = (i + 1 < to ? i + 1 : from) * 2;
      if ((i + 1 < to || arcClosed[a]) && pts[i * 2] === pts[j] && pts[i * 2 + 1] === pts[j + 1]) sharp++;
      onLattice = onLattice && Number.isInteger(pts[i * 2]) && Number.isInteger(pts[i * 2 + 1]);
    }
    sharpPoints += sharp;
    // An arc on the edge of the image may have sharp corners by right.
    const bends = arcClosed[a] ? to - from : to - from - 2;
    if (p.arcB[a] !== OUTSIDE && onLattice && bends > 0 && sharp * 2 === bends) pixelArcs++;
  }
  Object.assign(stats, {
    pieces: p.regionCount,
    arcs: arcClosed.length,
    closedArcs,
    points: pts.length / 2,
    rings: p.ringOffsets.length - 1,
    sharpPoints,
    pixelArcs,
  });
}

// --- Saved form ----------------------------------------------------------------------------------
//
// Little-endian. A head of 16 uint32: magic, format, bytes in all, width, height, N, K, arcs,
// points, ring refs, rings, label runs (0 = labels stored as they are), level name (4 words of
// ASCII). Then the arrays in the order of FIELDS, each starting on a multiple of 4. Label runs
// take the place of labels: a uint16 piece id per run, then a byte per run with its length.

const MAGIC = 0x7a504244; // "DBPz"
const FORMAT = 1;
const HEAD_WORDS = 16;
const align = (bytes) => Math.ceil(bytes / 4) * 4; // no bit tricks: damaged counts can pass 2^31

/** Runs of equal labels, at most 255 long. */
function countRuns(labels) {
  let runs = 0;
  for (let i = 0; i < labels.length; runs++) {
    const id = labels[i];
    const stop = Math.min(labels.length, i + 255);
    i++;
    while (i < stop && labels[i] === id) i++;
  }
  return runs;
}

/**
 * Pack a puzzle into one buffer. The format is private to this function and deserializePuzzle.
 * @param {Puzzle} p
 * @returns {ArrayBuffer}
 */
export function serializePuzzle(p) {
  const counts = countsOf(p);
  let runs = countRuns(p.labels);
  if (runs * 3 >= p.labels.length * 2) runs = 0;
  let size = HEAD_WORDS * 4;
  for (const [name] of FIELDS) {
    size += name === 'labels' && runs ? align(runs * 2) + align(runs) : align(p[name].byteLength);
  }

  const buf = new ArrayBuffer(size);
  new Uint32Array(buf, 0, HEAD_WORDS).set([
    MAGIC, FORMAT, size, p.width, p.height, counts.n, counts.k, counts.arcs, counts.points,
    counts.refs, counts.rings, runs,
  ]);
  const name16 = new Uint8Array(buf, 48, 16);
  for (let i = 0; i < p.level.length && i < 16; i++) name16[i] = p.level.charCodeAt(i);

  let at = HEAD_WORDS * 4;
  for (const [name, Type] of FIELDS) {
    if (name === 'labels' && runs) {
      const ids = new Uint16Array(buf, at, runs);
      const lengths = new Uint8Array(buf, at + align(runs * 2), runs);
      const { labels } = p;
      for (let i = 0, r = 0; r < runs; r++) {
        const from = i;
        const id = labels[i];
        const stop = Math.min(labels.length, i + 255);
        i++;
        while (i < stop && labels[i] === id) i++;
        ids[r] = id;
        lengths[r] = i - from;
      }
      at += align(runs * 2) + align(runs);
    } else {
      new Type(buf, at, p[name].length).set(p[name]);
      at += align(p[name].byteLength);
    }
  }
  return buf;
}

/**
 * Unpack a puzzle. Its arrays are views on `buf` (except labels when they were packed), so do
 * not change or transfer the buffer while the puzzle is in use.
 * @param {ArrayBuffer} buf
 * @returns {Puzzle}
 * @throws {Error} when the bytes are not a puzzle, are cut short, or come from a newer app
 */
export function deserializePuzzle(buf) {
  if (!(buf instanceof ArrayBuffer)) throw new Error('Saved puzzle: expected an ArrayBuffer');
  if (buf.byteLength < HEAD_WORDS * 4) throw new Error('Saved puzzle: the file is too short');
  const [magic, format, size, width, height, n, k, arcs, points, refs, rings, runs] =
    new Uint32Array(buf, 0, HEAD_WORDS);
  if (magic !== MAGIC) throw new Error('Saved puzzle: this is not a puzzle file');
  if (format > FORMAT) throw new Error(`Saved puzzle: format ${format} needs a newer version of the app`);
  if (format !== FORMAT) throw new Error(`Saved puzzle: format ${format} is not known`);
  if (size !== buf.byteLength) {
    throw new Error(`Saved puzzle: the file is damaged (${buf.byteLength} bytes, expected ${size})`);
  }

  const counts = { width, height, n, k, arcs, points, refs, rings };
  const level = String.fromCharCode(...new Uint8Array(buf, 48, 16)).replace(/\0+$/, '');
  const p = { version: 1, level, width, height, regionCount: n, colorCount: k };
  let at = HEAD_WORDS * 4;
  for (const [name, Type, length] of FIELDS) {
    const packed = name === 'labels' && runs > 0;
    const bytes = packed ? align(runs * 2) + align(runs) : align(length(counts) * Type.BYTES_PER_ELEMENT);
    if (at + bytes > size) throw new Error('Saved puzzle: the file is damaged (counts do not fit)');
    p[name] = packed
      ? unpackLabels(new Uint16Array(buf, at, runs), new Uint8Array(buf, at + align(runs * 2), runs), length(counts))
      : new Type(buf, at, length(counts));
    at += bytes;
  }
  if (at !== size) throw new Error('Saved puzzle: the file is damaged (counts do not fit)');
  return p;
}

function unpackLabels(ids, lengths, total) {
  // 255 is the longest run, so this also stops a damaged size from asking for absurd memory.
  if (total > ids.length * 255) throw new Error('Saved puzzle: the file is damaged (labels)');
  const labels = new Uint16Array(total);
  let i = 0;
  for (let r = 0; r < ids.length; r++) {
    const id = ids[r];
    const end = i + lengths[r];
    while (i < end) labels[i++] = id; // plain loop: runs are too short for fill() to pay off
  }
  if (i !== total) throw new Error('Saved puzzle: the file is damaged (labels)');
  return labels;
}

/**
 * The buffers to hand to postMessage so that a puzzle moves instead of being copied.
 * @param {Puzzle} p
 * @returns {ArrayBuffer[]} each buffer once
 */
export function puzzleTransferList(p) {
  return [...new Set(FIELDS.map(([name]) => p[name].buffer))];
}
