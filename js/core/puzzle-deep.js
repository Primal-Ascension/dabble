/**
 * The heavy half of validatePuzzle: a Puzzle against its own label map (SPEC sections 5 and 6.2),
 * and the crossing search, which the vectorizer uses too.
 *
 * puzzle.js imports this file and passes its own functions in, so there is no import cycle.
 */

const OUTSIDE = 0xffff;
/** Curves are flattened this finely before they are compared, px. */
export const FLAT_ERROR = 0.05;
/** Side of a square of the search grid, px. */
const CELL = 4;
/** Cross products below this count as "on the line". */
const EPS = 1e-7;

// --- Segments on a grid ----------------------------------------------------------------------

/**
 * @typedef {Object} SegmentGrid Which segments touch which grid square. Segment i runs from
 *   point i to point i + 1; there is none from the last point of a line.
 * @property {number} cols
 * @property {number} rows
 * @property {Uint32Array} start squares+1, into items
 * @property {Uint32Array} items segment numbers
 * @property {Uint32Array} lineOf per point, the line it is on
 */

/**
 * @param {Float64Array} pts x, y pairs of all lines
 * @param {Uint32Array} offsets lines+1, in points
 * @param {number} width
 * @param {number} height
 * @returns {SegmentGrid}
 */
export function buildSegmentGrid(pts, offsets, width, height) {
  const cols = Math.floor(width / CELL) + 1;
  const rows = Math.floor(height / CELL) + 1;
  const start = new Uint32Array(cols * rows + 1);
  const lineOf = new Uint32Array(pts.length / 2);

  /** Visit the squares along segment i, row by row; `visit` gets a square number. */
  const eachSquare = (i, visit) => {
    let x0 = pts[i * 2];
    let y0 = pts[i * 2 + 1];
    let x1 = pts[i * 2 + 2];
    let y1 = pts[i * 2 + 3];
    if (y0 > y1) {
      [x0, y0, x1, y1] = [x1, y1, x0, y0];
    }
    const r0 = Math.floor(y0 / CELL);
    const r1 = Math.floor(y1 / CELL);
    if (r0 === r1) {
      const c1 = Math.floor(Math.max(x0, x1) / CELL);
      for (let c = Math.floor(Math.min(x0, x1) / CELL); c <= c1; c++) visit(r0 * cols + c);
      return;
    }
    const slope = (x1 - x0) / (y1 - y0);
    for (let r = r0; r <= r1; r++) {
      const xa = r === r0 ? x0 : x0 + (r * CELL - y0) * slope;
      const xb = r === r1 ? x1 : x0 + ((r + 1) * CELL - y0) * slope;
      // The margin keeps rounding from losing a square the segment only just enters.
      const c0 = Math.max(0, Math.floor((Math.min(xa, xb) - 1e-6) / CELL));
      const c1 = Math.min(cols - 1, Math.floor((Math.max(xa, xb) + 1e-6) / CELL));
      for (let c = c0; c <= c1; c++) visit(r * cols + c);
    }
  };
  const eachSegment = (visit) => {
    for (let line = 0; line + 1 < offsets.length; line++) {
      const last = offsets[line + 1] - 1;
      for (let i = offsets[line]; i < last; i++) {
        lineOf[i] = line;
        if (pts[i * 2] !== pts[i * 2 + 2] || pts[i * 2 + 1] !== pts[i * 2 + 3]) visit(i);
      }
      lineOf[last] = line;
    }
  };

  const count = (square) => { start[square + 1]++; };
  eachSegment((i) => eachSquare(i, count));
  for (let s = 0; s < cols * rows; s++) start[s + 1] += start[s];
  const items = new Uint32Array(start[cols * rows]);
  const fill = start.slice(0, cols * rows);
  let segment = 0;
  const place = (square) => { items[fill[square]++] = segment; };
  eachSegment((i) => {
    segment = i;
    eachSquare(i, place);
  });
  return { cols, rows, start, items, lineOf };
}

/** Do two segments meet anywhere but at a shared end? Running along each other counts. */
export function segmentsConflict(ax, ay, bx, by, cx, cy, dx, dy) {
  if (Math.max(ax, bx) < Math.min(cx, dx) || Math.max(cx, dx) < Math.min(ax, bx)
    || Math.max(ay, by) < Math.min(cy, dy) || Math.max(cy, dy) < Math.min(ay, by)) return false;

  const foldsBack = (px, py, ux, uy, vx, vy) => {
    const cross = (ux - px) * (vy - py) - (uy - py) * (vx - px);
    return Math.abs(cross) <= EPS && (ux - px) * (vx - px) + (uy - py) * (vy - py) > 0;
  };
  if (ax === cx && ay === cy) return foldsBack(ax, ay, bx, by, dx, dy);
  if (ax === dx && ay === dy) return foldsBack(ax, ay, bx, by, cx, cy);
  if (bx === cx && by === cy) return foldsBack(bx, by, ax, ay, dx, dy);
  if (bx === dx && by === dy) return foldsBack(bx, by, ax, ay, cx, cy);

  const side = (px, py, qx, qy, rx, ry) => {
    const v = (qx - px) * (ry - py) - (qy - py) * (rx - px);
    return v > EPS ? 1 : v < -EPS ? -1 : 0;
  };
  // The boxes overlap, so with every end on or across the other's line the segments meet.
  return side(ax, ay, bx, by, cx, cy) * side(ax, ay, bx, by, dx, dy) <= 0
    && side(cx, cy, dx, dy, ax, ay) * side(cx, cy, dx, dy, bx, by) <= 0;
}

/**
 * Find places where lines cross, touch or overlap, other than at shared end points.
 * @param {Float64Array} pts x, y pairs of all lines
 * @param {Uint32Array} offsets lines+1, in points
 * @param {number} width
 * @param {number} height
 * @param {Object} [options]
 * @param {Uint8Array} [options.dirty] per line: report only pairs with a line marked 1
 * @param {number} [options.max=Infinity] stop after this many
 * @param {SegmentGrid} [options.grid] the grid, if it is already built
 * @returns {Array<{a: number, b: number, x: number, y: number}>} line numbers and roughly where
 */
export function findCrossings(pts, offsets, width, height, { dirty, max = Infinity, grid } = {}) {
  const { start, items, lineOf } = grid ?? buildSegmentGrid(pts, offsets, width, height);
  const found = [];
  for (let square = 0; square + 1 < start.length; square++) {
    const end = start[square + 1];
    for (let s = start[square]; s < end; s++) {
      const i = items[s];
      const marked = !dirty || dirty[lineOf[i]] === 1;
      const ax = pts[i * 2];
      const ay = pts[i * 2 + 1];
      const bx = pts[i * 2 + 2];
      const by = pts[i * 2 + 3];
      for (let t = s + 1; t < end; t++) {
        const j = items[t];
        if (!marked && dirty[lineOf[j]] !== 1) continue;
        if (segmentsConflict(ax, ay, bx, by, pts[j * 2], pts[j * 2 + 1], pts[j * 2 + 2], pts[j * 2 + 3])) {
          found.push({ a: lineOf[i], b: lineOf[j], x: ax, y: ay });
          if (found.length >= max) return found;
        }
      }
    }
  }
  return found;
}

// --- Deep check ----------------------------------------------------------------------------------

const pairKey = (a, b) => (a < b ? a * 65536 + b : b * 65536 + a);
const pieceName = (id) => (id === OUTSIDE ? 'the outside' : `piece ${id}`);

/**
 * Everything validatePuzzle checks only with deep: true. Expects a puzzle that already passed
 * the quick checks.
 * @param {import('./puzzle.js').Puzzle} p
 * @param {import('./puzzle.js').LevelConfig} level
 * @param {{add: function(string): void, full: function(): boolean}} list
 * @param {Object} stats filled with the worst errors found
 * @param {Object} tools validateSegmentation, regionStats and flattenArc from puzzle.js
 */
export function deepCheck(p, level, list, stats, { validateSegmentation, regionStats, flattenArc }) {
  const seg = validateSegmentation(p, { level });
  seg.errors.forEach((e) => list.add(e));
  if (!seg.ok) return; // the rest compares with the label map, which is broken

  const { area, bbox } = regionStats(p);
  for (let id = 0; id < p.regionCount; id++) {
    if (area[id] !== p.regionArea[id]) list.add(`piece ${id}: regionArea ${p.regionArea[id]}, counted ${area[id]}`);
    for (let k = id * 4; k < id * 4 + 4; k++) {
      if (bbox[k] !== p.regionBBox[k]) list.add(`piece ${id}: regionBBox[${k % 4}] ${p.regionBBox[k]}, counted ${bbox[k]}`);
    }
  }
  const arcsOf = checkNeighbours(p, list);
  checkEnds(p, list);
  checkImageEdge(p, list);
  checkRings(p, list);
  if (list.full()) return;
  checkAreas(p, list, stats);
  checkNumbers(p, list, stats);

  const flat = [];
  const offsets = new Uint32Array(p.arcA.length + 1);
  for (let a = 0; a < p.arcA.length; a++) offsets[a + 1] = flattenArc(p, a + 1, flat, FLAT_ERROR) / 2;
  const pts = Float64Array.from(flat);
  const grid = buildSegmentGrid(pts, offsets, p.width, p.height);
  checkInside(p, pts, offsets, list);
  const crossings = findCrossings(pts, offsets, p.width, p.height, { grid, max: 50 });
  stats.crossings = crossings.length;
  for (const c of crossings) {
    list.add(`arcs ${c.a} and ${c.b} cross or touch near (${c.x.toFixed(1)}, ${c.y.toFixed(1)})`);
  }
  checkFidelity(p, level.simplifyTol + 0.75, pts, offsets, grid, arcsOf, list, stats);
}

/** Visit every pixel edge with different pieces on its sides: (x0, y0, x1, y1, piece, piece). */
function eachBorder({ width: w, height: h, labels }, visit) {
  for (let y = 0; y < h; y++) {
    const row = y * w;
    visit(0, y, 0, y + 1, OUTSIDE, labels[row]);
    for (let x = 1; x < w; x++) {
      if (labels[row + x - 1] !== labels[row + x]) visit(x, y, x, y + 1, labels[row + x - 1], labels[row + x]);
    }
    visit(w, y, w, y + 1, labels[row + w - 1], OUTSIDE);
  }
  for (let x = 0; x < w; x++) {
    visit(x, 0, x + 1, 0, OUTSIDE, labels[x]);
    for (let y = 1, q = x; y < h; y++, q += w) {
      if (labels[q] !== labels[q + w]) visit(x, y, x + 1, y, labels[q], labels[q + w]);
    }
    visit(x, h, x + 1, h, labels[(h - 1) * w + x], OUTSIDE);
  }
}

/** Pieces that touch have an arc, and the other way round. Returns pair key -> small pair number. */
function checkNeighbours(p, list) {
  const pairs = new Map();
  for (let a = 0; a < p.arcA.length; a++) {
    const key = pairKey(p.arcA[a], p.arcB[a]);
    if (!pairs.has(key)) pairs.set(key, false);
  }
  eachBorder(p, (x0, y0, x1, y1, a, b) => {
    const key = pairKey(a, b);
    const seen = pairs.get(key);
    if (seen === undefined) list.add(`${pieceName(a)} and ${pieceName(b)} touch at (${x0}, ${y0}) but share no arc`);
    if (!seen) pairs.set(key, true);
  });
  for (const [key, touch] of pairs) {
    if (!touch) list.add(`an arc names ${pieceName(Math.floor(key / 65536))} and ${pieceName(key % 65536)}, which do not touch`);
  }
  return pairs;
}

/** Open arcs run between junctions of the label map; loops have at least three points. */
function checkEnds(p, list) {
  const { width: w, height: h, labels, arcPoints: pts, arcOffsets } = p;
  const label = (x, y) => (x < 0 || y < 0 || x >= w || y >= h ? OUTSIDE : labels[y * w + x]);
  for (let a = 0; a < p.arcA.length; a++) {
    if (p.arcClosed[a]) continue; // the point count was checked before
    for (const i of [arcOffsets[a], arcOffsets[a + 1] - 1]) {
      const x = pts[i * 2];
      const y = pts[i * 2 + 1];
      const around = Number.isInteger(x) && Number.isInteger(y)
        ? new Set([label(x - 1, y - 1), label(x, y - 1), label(x - 1, y), label(x, y)]) : new Set();
      if (around.size < 3) list.add(`arc ${a} ends at (${x}, ${y}), which is not a junction`);
      else if (!around.has(p.arcA[a]) || !around.has(p.arcB[a])) {
        list.add(`arc ${a} ends at (${x}, ${y}), where its pieces do not meet`);
      }
    }
  }
}

/**
 * Arcs with the outside on one side follow the edge of the image exactly: every control point on
 * it, every step along one side, every image corner stored twice in a row so that it stays sharp.
 * The area and distance limits alone let a corner or an edge be out by about 1 px. An image corner
 * is never a junction, so no arc ends on one.
 */
function checkImageEdge(p, list) {
  const { width: w, height: h, arcPoints: pts, arcOffsets } = p;
  /** The sides of the image a control point is on, one bit each; at a corner two. */
  const sidesAt = (i) => {
    const x = pts[i * 2];
    const y = pts[i * 2 + 1];
    return (x === 0 ? 1 : 0) | (x === w ? 2 : 0) | (y === 0 ? 4 : 0) | (y === h ? 8 : 0);
  };
  const same = (i, j) => pts[i * 2] === pts[j * 2] && pts[i * 2 + 1] === pts[j * 2 + 1];
  /** What is wrong with this arc first, or null. */
  const problem = (a) => {
    const from = arcOffsets[a];
    const to = arcOffsets[a + 1];
    const loop = p.arcClosed[a] === 1;
    for (let i = from; i < to; i++) {
      const at = `(${pts[i * 2]}, ${pts[i * 2 + 1]})`;
      const sides = sidesAt(i);
      if (sides === 0) return `has a point at ${at}, off the edge of the image`;
      const next = i + 1 < to ? i + 1 : loop ? from : -1;
      const ahead = next >= 0 ? sidesAt(next) : sides;
      if (ahead !== 0 && (sides & ahead) === 0) return `leaves the edge of the image after ${at}`;
      const before = i > from ? i - 1 : loop ? to - 1 : -1;
      const corner = (sides & 3) !== 0 && (sides & 12) !== 0;
      if (corner && !(next >= 0 && same(i, next)) && !(before >= 0 && same(i, before))) {
        return `stores the image corner ${at} only once`;
      }
    }
    return null;
  };
  for (let a = 0; a < p.arcA.length; a++) {
    if (p.arcB[a] !== OUTSIDE) continue; // arcA never is: the quick check saw to it
    const wrong = problem(a);
    if (wrong) list.add(`arc ${a} ${wrong}`);
  }
}

/** Rings are closed chains with the right signs, and use every arc side exactly once. */
function checkRings(p, list) {
  const { arcPoints: pts, arcOffsets, arcClosed, arcA, arcB } = p;
  const used = new Uint8Array(arcA.length * 2); // forward, reversed
  /** Point index at the start (0) or end (1) of a signed arc. */
  const endOf = (ref, end) => {
    const a = Math.abs(ref) - 1;
    return (ref > 0) === (end === 0) ? arcOffsets[a] : arcOffsets[a + 1] - 1;
  };
  for (let id = 0; id < p.regionCount; id++) {
    for (let r = p.regionRings[id]; r < p.regionRings[id + 1]; r++) {
      const from = p.ringOffsets[r];
      const to = p.ringOffsets[r + 1];
      for (let i = from; i < to; i++) {
        const ref = p.ringArcs[i];
        const a = Math.abs(ref) - 1;
        used[a * 2 + (ref < 0 ? 1 : 0)]++;
        if ((ref > 0 ? arcA[a] : arcB[a]) !== id) list.add(`piece ${id} uses arc ${ref} with the wrong sign`);
        if (arcClosed[a]) {
          if (to - from !== 1) list.add(`piece ${id}: closed arc ${a} is chained to others`);
          continue;
        }
        const next = p.ringArcs[i + 1 < to ? i + 1 : from];
        const e = endOf(ref, 1) * 2;
        const s = endOf(next, 0) * 2;
        if (arcClosed[Math.abs(next) - 1] || pts[e] !== pts[s] || pts[e + 1] !== pts[s + 1]) {
          list.add(`piece ${id}: arc ${ref} does not end where arc ${next} begins`);
        }
      }
    }
  }
  for (let a = 0; a < arcA.length; a++) {
    if (used[a * 2] !== 1) list.add(`arc ${a} is used ${used[a * 2]} times forward`);
    const back = arcB[a] === OUTSIDE ? 0 : 1;
    if (used[a * 2 + 1] !== back) list.add(`arc ${a} is used ${used[a * 2 + 1]} times reversed, expected ${back}`);
  }
}

/** Signed area under an arc's drawn curve, forward: chord polygon plus 2/3 of control triangles. */
function curveArea(p, a) {
  const { arcPoints: pts } = p;
  const from = p.arcOffsets[a];
  const n = p.arcOffsets[a + 1] - from;
  const X = (i) => pts[(from + (i % n)) * 2];
  const Y = (i) => pts[(from + (i % n)) * 2 + 1];
  const joint = (i) => [(X(i) + X(i + 1)) / 2, (Y(i) + Y(i + 1)) / 2];
  const under = (u, v) => (u[0] * v[1] - v[0] * u[1]) / 2;
  const loop = p.arcClosed[a] === 1;
  if (n === 2) return under([X(0), Y(0)], [X(1), Y(1)]);
  let pen = joint(loop ? n - 1 : 0);
  let sum = loop ? 0 : under([X(0), Y(0)], pen);
  for (let i = loop ? 0 : 1; i < (loop ? n : n - 1); i++) {
    const c = [X(i), Y(i)];
    const end = joint(i);
    sum += under(pen, end) + (2 / 3) * (under(pen, c) + under(c, end) + under(end, pen));
    pen = end;
  }
  return loop ? sum : sum + under(pen, [X(n - 1), Y(n - 1)]);
}

function checkAreas(p, list, stats) {
  const arcArea = Float64Array.from(p.arcA, (_, a) => curveArea(p, a));
  let worst = 0;
  let worstShare = 0;
  let loose = 0;
  for (let id = 0; id < p.regionCount; id++) {
    let total = 0;
    let first = 0;
    for (let r = p.regionRings[id]; r < p.regionRings[id + 1]; r++) {
      let sum = 0;
      for (let i = p.ringOffsets[r]; i < p.ringOffsets[r + 1]; i++) {
        const ref = p.ringArcs[i];
        sum += ref > 0 ? arcArea[ref - 1] : -arcArea[-ref - 1];
      }
      if (r === p.regionRings[id]) {
        first = sum;
        if (!(sum > 0)) list.add(`piece ${id}: the outer ring runs the wrong way (area ${sum.toFixed(2)})`);
      } else {
        if (!(sum < 0)) list.add(`piece ${id}: hole ${r} runs the wrong way (area ${sum.toFixed(2)})`);
        if (-sum > first) list.add(`piece ${id}: the first ring is not the largest`);
      }
      total += sum;
    }
    const want = p.regionArea[id];
    const error = Math.abs(total - want);
    worst = Math.max(worst, error);
    if (want >= 34) worstShare = Math.max(worstShare, error / want); // below that the px limits rule
    if (error > Math.max(2, 0.06 * want)) loose++;
    if (error > Math.max(4, 0.15 * want)) {
      list.add(`piece ${id}: area ${total.toFixed(1)} drawn, ${want} in pixels`);
    }
  }
  if (loose > p.regionCount * 0.01) list.add(`${loose} pieces are over the 2 px / 6% area limit`);
  stats.worstAreaError = worst;
  stats.worstAreaPercent = worstShare * 100;
  stats.piecesOverAreaLimit = loose;
}

/** Distance from (px, py) to the nearest pixel square that is not the piece's, or to the edge. */
function clearance({ width: w, height: h, labels }, id, px, py) {
  let best = Math.min(px, py, w - px, h - py);
  const cx = Math.min(w - 1, Math.floor(px));
  const cy = Math.min(h - 1, Math.floor(py));
  const at = (x, y) => {
    if (x < 0 || y < 0 || x >= w || y >= h || labels[y * w + x] === id) return;
    const dx = Math.max(x - px, px - x - 1, 0);
    const dy = Math.max(y - py, py - y - 1, 0);
    best = Math.min(best, Math.sqrt(dx * dx + dy * dy));
  };
  // Square rings outwards; the ring at distance r is at least r - 1 away.
  for (let r = 0; r - 1 < best; r++) {
    for (let k = -r; k <= r; k++) {
      at(cx + k, cy - r);
      at(cx + k, cy + r);
      at(cx - r, cy + k);
      at(cx + r, cy + k);
    }
  }
  return best;
}

function checkNumbers(p, list, stats) {
  let worst = 0;
  let smallest = Infinity;
  for (let id = 0; id < p.regionCount; id++) {
    const r = clearance(p, id, p.labelX[id], p.labelY[id]);
    const at = `(${p.labelX[id]}, ${p.labelY[id]})`;
    if (!(r > 0)) list.add(`piece ${id}: the number at ${at} is not inside`);
    const error = Math.abs(r - p.labelR[id]);
    if (error > 0.5) list.add(`piece ${id}: labelR ${p.labelR[id].toFixed(2)} at ${at}, measured ${r.toFixed(2)}`);
    worst = Math.max(worst, error);
    smallest = Math.min(smallest, r);
  }
  stats.worstLabelRError = worst;
  stats.smallestLabelR = smallest;
}

/** Every number sits inside its piece as drawn (even-odd), so no outline jumped over a piece. */
function checkInside(p, pts, offsets, list) {
  for (let id = 0; id < p.regionCount; id++) {
    const x = p.labelX[id];
    const y = p.labelY[id];
    let inside = false;
    for (let i = p.ringOffsets[p.regionRings[id]]; i < p.ringOffsets[p.regionRings[id + 1]]; i++) {
      const a = Math.abs(p.ringArcs[i]) - 1;
      for (let k = offsets[a]; k + 1 < offsets[a + 1]; k++) {
        const y0 = pts[k * 2 + 1];
        const y1 = pts[k * 2 + 3];
        if ((y0 > y) !== (y1 > y)
          && x < pts[k * 2] + ((y - y0) / (y1 - y0)) * (pts[k * 2 + 2] - pts[k * 2])) inside = !inside;
      }
    }
    if (!inside) list.add(`piece ${id}: the number at (${x}, ${y}) is outside the drawn outline`);
  }
}

/** Curves against pixel edges, both ways. */
function checkFidelity(p, limit, pts, offsets, grid, arcsOf, list, stats) {
  const { width: w, height: h, labels, arcA, arcB } = p;
  const label = (x, y) => (x < 0 || y < 0 || x >= w || y >= h ? OUTSIDE : labels[y * w + x]);
  const reach = Math.ceil(limit) + 1;

  /** Squared distance to the nearest pixel edge between pieces a and b, if within reach. */
  const toBorder = (px, py, a, b) => {
    const cx = Math.floor(px);
    const cy = Math.floor(py);
    let best = Infinity;
    for (let y = cy - reach; y <= cy + reach; y++) {
      const ey = Math.max(y - py, py - y - 1, 0);
      const ty = y - py;
      for (let x = cx - reach; x <= cx + reach; x++) {
        const here = label(x, y);
        if (here !== a && here !== b) continue;
        const other = here === a ? b : a;
        const ex = Math.max(x - px, px - x - 1, 0);
        const tx = x - px;
        if (label(x - 1, y) === other) best = Math.min(best, tx * tx + ey * ey);
        if (label(x, y - 1) === other) best = Math.min(best, ex * ex + ty * ty);
        // The image's right and bottom edges have no pixel beyond them to look back from.
        if (other === OUTSIDE && x === w - 1) best = Math.min(best, (tx + 1) ** 2 + ey * ey);
        if (other === OUTSIDE && y === h - 1) best = Math.min(best, ex * ex + (ty + 1) ** 2);
      }
    }
    return best;
  };

  let worstOut = 0;
  for (let a = 0; a < arcA.length; a++) {
    let arcWorst = 0;
    let where = 0;
    for (let i = offsets[a]; i + 1 < offsets[a + 1]; i++) {
      const dx = pts[i * 2 + 2] - pts[i * 2];
      const dy = pts[i * 2 + 3] - pts[i * 2 + 1];
      const cuts = Math.max(1, Math.ceil(Math.sqrt(dx * dx + dy * dy) / 0.5));
      for (let k = 0; k < cuts; k++) {
        const d = toBorder(pts[i * 2] + (dx * k) / cuts, pts[i * 2 + 1] + (dy * k) / cuts, arcA[a], arcB[a]);
        if (d > arcWorst) {
          arcWorst = d;
          where = i;
        }
      }
    }
    arcWorst = Math.sqrt(arcWorst);
    if (arcWorst > limit) {
      const far = arcWorst < Infinity ? `${arcWorst.toFixed(2)} px` : `over ${reach} px`;
      list.add(`arc ${a} strays ${far} from its border near (${pts[where * 2].toFixed(1)}, ${pts[where * 2 + 1].toFixed(1)})`);
    }
    worstOut = Math.max(worstOut, arcWorst);
  }

  // Number the pairs, so that comparing a segment's pair is one integer comparison.
  let next = 0;
  for (const key of arcsOf.keys()) arcsOf.set(key, next++);
  const pairOfArc = Uint32Array.from(arcA, (a, i) => arcsOf.get(pairKey(a, arcB[i])));
  const { cols, rows, start, items, lineOf } = grid;
  const toCurve = (px, py, pair) => {
    let best = Infinity;
    const c1 = Math.min(cols - 1, Math.floor((px + reach) / CELL));
    const r1 = Math.min(rows - 1, Math.floor((py + reach) / CELL));
    for (let r = Math.max(0, Math.floor((py - reach) / CELL)); r <= r1; r++) {
      for (let c = Math.max(0, Math.floor((px - reach) / CELL)); c <= c1; c++) {
        const square = r * cols + c;
        for (let s = start[square]; s < start[square + 1]; s++) {
          const i = items[s];
          if (pairOfArc[lineOf[i]] !== pair) continue;
          const ax = pts[i * 2];
          const ay = pts[i * 2 + 1];
          const dx = pts[i * 2 + 2] - ax;
          const dy = pts[i * 2 + 3] - ay;
          const t = Math.min(1, Math.max(0, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)));
          const d = (px - ax - t * dx) ** 2 + (py - ay - t * dy) ** 2;
          if (d < best) best = d;
        }
      }
    }
    return best;
  };
  let worstIn = 0;
  const reported = new Set(); // one message per pair of pieces
  eachBorder(p, (x0, y0, x1, y1, a, b) => {
    const pair = arcsOf.get(pairKey(a, b));
    // The ends of the pixel edge are its farthest points, so they stand for all of it.
    const d = Math.sqrt(Math.max(toCurve(x0, y0, pair), toCurve(x1, y1, pair), toCurve((x0 + x1) / 2, (y0 + y1) / 2, pair)));
    if (d > limit && !reported.has(pair)) {
      reported.add(pair);
      list.add(`the border of ${pieceName(a)} and ${pieceName(b)} at (${x0}, ${y0}) has no curve within ${limit.toFixed(2)} px`);
    }
    if (d > worstIn) worstIn = d;
  });
  stats.worstDeviation = Math.max(worstOut, worstIn);
  stats.worstCurveToBorder = worstOut;
  stats.worstBorderToCurve = worstIn;
  stats.deviationLimit = limit;
}
