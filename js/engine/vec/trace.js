/**
 * From the label map to arcs and rings on the pixel lattice: exact, no geometry decisions yet.
 *
 * Directions are 0 right, 1 down, 2 left, 3 up. Lattice corner (x, y) is the top-left corner of
 * pixel (x, y).
 */
import { OUTSIDE } from '../../core/puzzle.js';

const DX = [1, 0, -1, 0];
const DY = [0, 1, 0, -1];

/** Typed array that doubles when full; used where the final size is only known at the end. */
class Grow {
  constructor(Type, size) {
    this.data = new Type(size);
    this.length = 0;
  }

  push(value) {
    if (this.length === this.data.length) this.double();
    this.data[this.length++] = value;
  }

  double() {
    const bigger = new this.data.constructor(this.data.length * 2);
    bigger.set(this.data);
    this.data = bigger;
  }

  /** The filled part, in a buffer of its own. */
  trim() {
    return this.data.slice(0, this.length);
  }
}

/**
 * @typedef {Object} Trace
 * @property {number} arcCount
 * @property {Uint16Array} x lattice corners of all arcs; a closed arc lists each corner once
 * @property {Uint16Array} y
 * @property {Uint32Array} offsets arcCount+1, into x and y
 * @property {Uint16Array} arcA piece on the right
 * @property {Uint16Array} arcB piece on the left, or OUTSIDE
 * @property {Uint8Array} closed
 * @property {Int32Array} startJ junction index at the start of an open arc, -1 for a closed one
 * @property {Int32Array} endJ
 * @property {Int32Array} spokes four per junction, by direction: the signed arc leaving there, or 0
 */

/**
 * Walk every border in the label map.
 * @param {import('../../core/puzzle.js').Segmentation} seg
 * @returns {Trace}
 */
export function traceArcs(seg) {
  const { width: w, height: h, labels } = seg;
  const stride = w + 1;
  const { borders, junctionAt, junctions, sides } = markCorners(labels, w, h);

  // Every pixel side is on one arc and adds one corner to it; open arcs have one more.
  const xs = new Uint16Array(sides + junctions.length * 2);
  const ys = new Uint16Array(sides + junctions.length * 2);
  let filled = 0;
  const offsets = new Grow(Uint32Array, 1024);
  const arcA = new Grow(Uint16Array, 1024);
  const arcB = new Grow(Uint16Array, 1024);
  const closed = new Grow(Uint8Array, 1024);
  const startJ = new Grow(Int32Array, 1024);
  const endJ = new Grow(Int32Array, 1024);
  const spokes = new Int32Array(junctions.length * 4);
  offsets.push(0);

  const label = (x, y) => (x < 0 || y < 0 || x >= w || y >= h ? OUTSIDE : labels[y * w + x]);
  /** The piece to the right of a step from corner (x, y) in direction d. */
  const rightOf = (x, y, d) => label(x - (d === 1 || d === 2 ? 1 : 0), y - (d >= 2 ? 1 : 0));

  /** Follow the border from a corner until the next junction, or back to the start of a loop. */
  function walk(x0, y0, dir, fromJunction) {
    const arc = arcA.length;
    const right = rightOf(x0, y0, dir);
    const left = rightOf(x0 + DX[dir], y0 + DY[dir], (dir + 2) & 3);
    let x = x0;
    let y = y0;
    let d = dir;
    xs[filled] = x;
    ys[filled++] = y;
    for (;;) {
      const p = y * stride + x;
      borders[p] &= ~(1 << d);
      x += DX[d];
      y += DY[d];
      const q = y * stride + x;
      borders[q] &= ~(1 << ((d + 2) & 3));
      if (junctionAt[q] > 0) {
        xs[filled] = x;
        ys[filled++] = y;
        break;
      }
      if (x === x0 && y === y0) break; // a loop: its first corner is already stored
      xs[filled] = x;
      ys[filled++] = y;
      const next = borders[q]; // exactly one bit is left on a corner that is no junction
      d = next === 1 ? 0 : next === 2 ? 1 : next === 4 ? 2 : 3;
    }
    if (fromJunction) {
      const j0 = junctionAt[y0 * stride + x0] - 1;
      const j1 = junctionAt[y * stride + x] - 1;
      startJ.push(j0);
      endJ.push(j1);
      spokes[j0 * 4 + dir] = arc + 1;
      spokes[j1 * 4 + ((d + 2) & 3)] = -(arc + 1);
    } else {
      startJ.push(-1);
      endJ.push(-1);
    }
    closed.push(fromJunction ? 0 : 1);
    arcA.push(right);
    arcB.push(left);
    offsets.push(filled);
  }

  for (let j = 0; j < junctions.length; j++) {
    const y = Math.floor(junctions[j] / stride);
    const x = junctions[j] - y * stride;
    for (let d = 0; d < 4; d++) {
      // A border with the outside on its right is walked from its other end instead.
      if (borders[junctions[j]] & (1 << d) && rightOf(x, y, d) !== OUTSIDE) walk(x, y, d, true);
    }
  }
  // Whatever is left has no junction on it. In raster order the first corner of a loop met is a
  // top-left one, so walking right keeps the inside of the loop on the right.
  for (let y = 0, p = 0; y <= h; y++) {
    for (let x = 0; x <= w; x++, p++) {
      if (borders[p]) walk(x, y, 0, false);
    }
  }

  return {
    arcCount: arcA.length,
    x: xs.slice(0, filled),
    y: ys.slice(0, filled),
    offsets: offsets.trim(),
    arcA: arcA.trim(),
    arcB: arcB.trim(),
    closed: closed.trim(),
    startJ: startJ.trim(),
    endJ: endJ.trim(),
    spokes,
  };
}

/** For each lattice corner, which of its four sides are borders (bit = direction). */
function markCorners(labels, w, h) {
  const stride = w + 1;
  const borders = new Uint8Array(stride * (h + 1));
  const junctionAt = new Int32Array(stride * (h + 1)); // junction index + 1, or 0
  const junctions = new Grow(Int32Array, 1024);
  let ends = 0; // ends of pixel sides: two for each

  for (let y = 0, p = 0; y <= h; y++) {
    const up = (y - 1) * w;
    const down = y * w;
    for (let x = 0; x <= w; x++, p++) {
      const nw = x > 0 && y > 0 ? labels[up + x - 1] : OUTSIDE;
      const ne = x < w && y > 0 ? labels[up + x] : OUTSIDE;
      const sw = x > 0 && y < h ? labels[down + x - 1] : OUTSIDE;
      const se = x < w && y < h ? labels[down + x] : OUTSIDE;
      if (nw === ne && nw === sw && nw === se) continue;
      const right = ne !== se ? 1 : 0;
      const below = sw !== se ? 1 : 0;
      const left = nw !== sw ? 1 : 0;
      const above = nw !== ne ? 1 : 0;
      borders[p] = right | (below << 1) | (left << 2) | (above << 3);
      const meet = right + below + left + above;
      ends += meet;
      // Three or four borders meet exactly where three or more pieces do. (Two pieces in a
      // checker pattern would need one of them to be split, which a valid map never has.)
      if (meet >= 3) {
        junctions.push(p);
        junctionAt[p] = junctions.length;
      }
    }
  }
  return { borders, junctionAt, junctions: junctions.trim(), sides: ends / 2 };
}

/** Direction of the unit step between two neighbouring lattice corners. */
function stepDirection(dx, dy) {
  if (dx !== 0) return dx > 0 ? 0 : 2;
  return dy > 0 ? 1 : 3;
}

/**
 * Chain arcs into rings, outer boundary first (SPEC section 5 rule 4).
 * @param {Trace} trace
 * @param {number} regionCount
 * @returns {{ringArcs: Int32Array, ringOffsets: Uint32Array, regionRings: Uint32Array}}
 */
export function chainRings(trace, regionCount) {
  const { arcCount, x, y, offsets, arcA, arcB, closed, startJ, endJ, spokes } = trace;
  const used = new Uint8Array(arcCount * 2); // forward, reversed
  const refs = new Grow(Int32Array, arcCount * 2 + 1);
  const starts = new Grow(Uint32Array, regionCount + 1);
  const owner = new Grow(Uint16Array, regionCount + 1);
  const area = new Grow(Float64Array, regionCount + 1);
  const arcArea = doubledAreas(trace);

  /** Direction of travel on arrival at the end of a signed arc. */
  const arrival = (ref) => {
    const a = Math.abs(ref) - 1;
    const i = ref > 0 ? offsets[a + 1] - 1 : offsets[a];
    const j = ref > 0 ? i - 1 : i + 1;
    return stepDirection(x[i] - x[j], y[i] - y[j]);
  };

  for (let half = 0; half < arcCount * 2; half++) {
    const first = half >> 1;
    if (used[half]) continue;
    const piece = half & 1 ? arcB[first] : arcA[first];
    if (piece === OUTSIDE) continue;
    let sum = 0;
    let ref = half & 1 ? -(first + 1) : first + 1;
    starts.push(refs.length);
    owner.push(piece);
    for (;;) {
      const a = Math.abs(ref) - 1;
      used[a * 2 + (ref < 0 ? 1 : 0)] = 1;
      refs.push(ref);
      sum += ref > 0 ? arcArea[a] : -arcArea[a];
      if (closed[a]) break;
      // Keep hugging the same pixel: right turn, straight on, left turn. Where a piece touches
      // itself at a corner this carries one ring through the junction twice.
      const j = ref > 0 ? endJ[a] : startJ[a];
      const d = arrival(ref);
      ref = spokes[j * 4 + ((d + 1) & 3)] || spokes[j * 4 + d] || spokes[j * 4 + ((d + 3) & 3)];
      if (used[(Math.abs(ref) - 1) * 2 + (ref < 0 ? 1 : 0)]) break; // back at the first arc
    }
    area.push(sum);
  }

  // Sort rings by piece with the outer boundary first; the others keep the order they were found.
  const ringCount = starts.length;
  const ringArea = area.data;
  const byPiece = Array.from({ length: ringCount }, (_, r) => r);
  byPiece.sort((a, b) => owner.data[a] - owner.data[b]
    || (ringArea[b] > 0) - (ringArea[a] > 0) || a - b);
  starts.push(refs.length);

  const ringArcs = new Int32Array(refs.length);
  const ringOffsets = new Uint32Array(ringCount + 1);
  const regionRings = new Uint32Array(regionCount + 1);
  let out = 0;
  byPiece.forEach((r, i) => {
    const part = refs.data.subarray(starts.data[r], starts.data[r + 1]);
    ringArcs.set(part, out);
    out += part.length;
    ringOffsets[i + 1] = out;
    regionRings[owner.data[r] + 1] = i + 1;
  });
  for (let id = 1; id <= regionCount; id++) {
    if (regionRings[id] < regionRings[id - 1]) regionRings[id] = regionRings[id - 1];
  }
  return { ringArcs, ringOffsets, regionRings };
}

/**
 * Shoelace sum (twice the area) along each arc on the lattice, first corner to last. Added up
 * round a ring it is twice the ring's area, whatever the origin.
 * @param {Trace} trace
 * @returns {Float64Array}
 */
export function doubledAreas({ arcCount, x, y, offsets, closed }) {
  const out = new Float64Array(arcCount);
  for (let a = 0; a < arcCount; a++) {
    const from = offsets[a];
    const to = offsets[a + 1];
    let sum = 0;
    for (let i = from; i + 1 < to; i++) sum += x[i] * y[i + 1] - x[i + 1] * y[i];
    if (closed[a]) sum += x[to - 1] * y[from] - x[from] * y[to - 1];
    out[a] = sum;
  }
  return out;
}
