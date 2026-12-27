/**
 * How each arc is drawn. Every arc starts on the best-looking rung of a ladder and only climbs
 * down when it collides with a neighbour, strays from its border, or costs a piece its area:
 *
 *   0  a straight line where the pixels allow one, else a smooth curve that runs on into the
 *      matching arc across a junction
 *   1  always the smooth curve, which keeps the exact area on both sides
 *   2  a tight curve that hugs the pixels
 *   3  the pixel outline itself, every point sharp
 */
import { OUTSIDE } from '../../core/puzzle.js';
import { Fitter, distance2 } from './fit.js';
import { Smoother } from './smooth.js';
import { doubledAreas } from './trace.js';

/** Rung of an arc that already is its pixel outline. */
export const EXACT = 3;

/** Straight arcs this long set the direction at a junction; shorter ones follow, px. */
const RIGID = 16;
/** Two arcs that meet within this angle of straight on are drawn as one line (cosine). */
const RUN_ON = -Math.cos((42 * Math.PI) / 180);
/** Farthest a short straight arc may bow to meet its neighbours' directions, px. */
const MAX_BOW = 0.45;

const KIND_CURVE = 0;
const KIND_STRAIGHT = 1; // may be drawn as one line
const KIND_FIXED = 2; // on the image edge, or a single pixel side: exact from the start

export class ArcBook {
  /**
   * @param {import('./trace.js').Trace} trace
   * @param {import('../../core/puzzle.js').LevelConfig} level
   * @param {number} width
   * @param {number} height
   */
  constructor(trace, level, width, height) {
    const n = trace.arcCount;
    this.trace = trace;
    this.width = width;
    this.height = height;
    const tol = level.simplifyTol;
    this.look = {
      stiffness: 14 * (tol / 0.6) ** 3,
      maxDev: 0.55 + 0.3 * tol,
      jointError: 0.06 + 0.1 * tol,
      // Below the promise in SPEC 6.2, because the check here only looks near by.
      limit: tol + 0.65,
    };
    this.kind = new Uint8Array(n);
    this.rung = new Uint8Array(n);
    this.target = doubledAreas(trace);
    this.sx = new Float64Array(trace.x.length);
    this.sy = new Float64Array(trace.x.length);
    /** Unit direction out of each end, two numbers per end, two ends per arc; 0, 0 for none. */
    this.dirs = new Float64Array(n * 4);
    // Control points of all arcs. A refit is added at the end; pack() drops what it replaced.
    this.points = new Float32Array(Math.max(1024, trace.x.length));
    this.pointCount = 0;
    this.start = new Uint32Array(n);
    this.length = new Uint32Array(n);
    this.smoother = new Smoother();
    this.fitter = new Fitter();
    this.line = [];
  }

  /** Sort arcs by kind and find the smooth line of each. */
  smoothAll() {
    const { trace, kind, look, sx, sy } = this;
    for (let a = 0; a < trace.arcCount; a++) {
      kind[a] = this.classify(a);
      const from = trace.offsets[a];
      const n = trace.offsets[a + 1] - from;
      if (kind[a] === KIND_FIXED) {
        this.rung[a] = EXACT;
        sx.set(trace.x.subarray(from, from + n), from);
        sy.set(trace.y.subarray(from, from + n), from);
      } else {
        this.smooth(a, look.stiffness, look.maxDev);
      }
    }
    this.matchDirections();
  }

  smooth(a, stiffness, maxDev) {
    const { trace } = this;
    const from = trace.offsets[a];
    const n = trace.offsets[a + 1] - from;
    const run = (steps) => this.smoother.run(trace.x, trace.y, from, n, trace.closed[a] === 1,
      stiffness, maxDev, steps, this.sx, this.sy);
    if (!run(true)) run(false);
  }

  classify(a) {
    const { trace } = this;
    const { x, y, offsets } = trace;
    if (trace.arcB[a] === OUTSIDE) return KIND_FIXED;
    if (trace.closed[a]) return KIND_CURVE;
    const from = offsets[a];
    const last = offsets[a + 1] - 1;
    if (last - from === 1) return KIND_FIXED;
    const dx = x[last] - x[from];
    const dy = y[last] - y[from];
    if (dx === 0 && dy === 0) return KIND_CURVE;
    if (Math.abs(dx) + Math.abs(dy) !== last - from) return KIND_CURVE; // it doubles back
    // A pixel staircase belongs to one straight line exactly when all its corners fit in a strip
    // this wide along the line. The direction is taken from the two ends here, which may each be
    // off by a part of a pixel; on a long line that needs some slack.
    let lo = 0;
    let hi = 0;
    for (let i = from + 1; i < last; i++) {
      const off = (x[i] - x[from]) * dy - (y[i] - y[from]) * dx;
      if (off < lo) lo = off;
      if (off > hi) hi = off;
    }
    const len = Math.sqrt(dx * dx + dy * dy);
    const slack = 0.5 * Math.min(1, Math.max(0, (len - 10) / 20)) * len;
    return hi - lo <= Math.abs(dx) + Math.abs(dy) + slack ? KIND_STRAIGHT : KIND_CURVE;
  }

  /**
   * At each junction, pair up the arcs that nearly continue each other and give both the same
   * tangent there, so the eye sees one line passing by and not a kink.
   */
  matchDirections() {
    const { trace, kind, dirs } = this;
    const { spokes, offsets, x, y } = trace;
    const ux = [0, 0, 0, 0];
    const uy = [0, 0, 0, 0];
    const weight = [0, 0, 0, 0];
    for (let j = 0; j < spokes.length; j += 4) {
      for (let d = 0; d < 4; d++) {
        const ref = spokes[j + d];
        weight[d] = 0;
        if (ref === 0) continue;
        const a = Math.abs(ref) - 1;
        if (trace.arcB[a] === OUTSIDE) continue;
        const from = offsets[a];
        const last = offsets[a + 1] - 1;
        const at = ref > 0 ? from : last;
        // Look a few pixels ahead, but not past the middle of a short arc.
        const ahead = kind[a] === KIND_CURVE ? Math.min(6, (last - from + 1) >> 1) : last - from;
        const to = ref > 0 ? at + ahead : at - ahead;
        const px = kind[a] === KIND_STRAIGHT ? x[to] : this.sx[to];
        const py = kind[a] === KIND_STRAIGHT ? y[to] : this.sy[to];
        const dx = px - x[at];
        const dy = py - y[at];
        const len = Math.sqrt(dx * dx + dy * dy);
        if (len < 2) continue; // too short to have a direction of its own
        ux[d] = dx / len;
        uy[d] = dy / len;
        weight[d] = kind[a] === KIND_STRAIGHT && len >= RIGID ? 1e6 : Math.min(len, 6);
      }
      for (;;) {
        let best = RUN_ON;
        let p = -1;
        let q = -1;
        for (let d = 0; d < 3; d++) {
          for (let e = d + 1; e < 4; e++) {
            if (weight[d] === 0 || weight[e] === 0) continue;
            const dot = ux[d] * ux[e] + uy[d] * uy[e];
            if (dot < best) {
              best = dot;
              p = d;
              q = e;
            }
          }
        }
        if (p < 0) break;
        const tx = weight[p] * ux[p] - weight[q] * ux[q];
        const ty = weight[p] * uy[p] - weight[q] * uy[q];
        const len = Math.sqrt(tx * tx + ty * ty);
        this.setDirection(spokes[j + p], tx / len, ty / len);
        this.setDirection(spokes[j + q], -tx / len, -ty / len);
        weight[p] = 0;
        weight[q] = 0;
      }
    }
  }

  setDirection(ref, dx, dy) {
    const at = (Math.abs(ref) - 1) * 4 + (ref > 0 ? 0 : 2);
    this.dirs[at] = dx;
    this.dirs[at + 1] = dy;
  }

  /** Direction out of the start (0) or end (1) of an arc, or null. */
  direction(a, end) {
    const at = a * 4 + end * 2;
    const dx = this.dirs[at];
    const dy = this.dirs[at + 1];
    return dx === 0 && dy === 0 ? null : [dx, dy];
  }

  fitAll() {
    for (let a = 0; a < this.trace.arcCount; a++) {
      while (!this.fit(a)) this.rung[a]++;
    }
  }

  /** One rung down, or more if the next one strays from the border too. */
  refit(a) {
    // On the first two rungs a curve is drawn the same way.
    if (this.rung[a] === 0 && this.kind[a] === KIND_CURVE) this.rung[a] = 1;
    do this.rung[a]++; while (!this.fit(a));
  }

  /** Draw an arc on its present rung. Returns false when the result is too far off. */
  fit(a) {
    const { trace, look, fitter, sx, sy } = this;
    const rung = this.rung[a];
    const from = trace.offsets[a];
    const n = trace.offsets[a + 1] - from;
    const loop = trace.closed[a] === 1;
    fitter.reset();
    if (rung === EXACT) {
      this.addOutline(from, n, loop);
      this.keep(a);
      return true;
    }
    if (rung === 0 && this.kind[a] === KIND_STRAIGHT) {
      this.addStraight(a, from, n);
    } else {
      if (rung === 2) this.smooth(a, 0.6, 0.45);
      const fineness = rung === 2 ? 2 : 1;
      if (loop) {
        fitter.addLoop(sx, sy, from, n, fineness, look.jointError);
      } else {
        fitter.add(trace.x[from], trace.y[from], 0);
        fitter.addOpen(sx, sy, from, n, fineness, look.jointError,
          rung === 2 ? null : this.direction(a, 0), rung === 2 ? null : this.direction(a, 1),
          trace.startJ[a] === trace.endJ[a] ? 4 : 1);
        fitter.add(trace.x[from + n - 1], trace.y[from + n - 1], 0);
      }
      fitter.matchArea(loop, this.target[a]);
    }
    fitter.settle(this.width, this.height);
    if (this.strays(from, n, loop)) return false;
    this.keep(a);
    return true;
  }

  /** The pixel outline: every turn a sharp corner, straight runs without points between. */
  addOutline(from, n, loop) {
    const { x, y } = this.trace;
    const { fitter } = this;
    for (let i = 0; i < n; i++) {
      const k = from + i;
      if (!loop && (i === 0 || i === n - 1)) {
        fitter.add(x[k], y[k], 0);
        continue;
      }
      const p = from + (i + n - 1) % n;
      const q = from + (i + 1) % n;
      if ((x[p] === x[q]) || (y[p] === y[q])) continue;
      fitter.add(x[k], y[k], 0);
      fitter.add(x[k], y[k], 0);
    }
  }

  /** One line, or a very slight S or C when a neighbour across a junction asks for it. */
  addStraight(a, from, n) {
    const { x, y } = this.trace;
    const { fitter } = this;
    const last = from + n - 1;
    const dx = x[last] - x[from];
    const dy = y[last] - y[from];
    const len = Math.sqrt(dx * dx + dy * dy);
    const d0 = this.direction(a, 0);
    const d1 = this.direction(a, 1);
    fitter.add(x[from], y[from], 0);
    if (len < RIGID && len > 3 && (d0 || d1)) {
      const cx = dx / len;
      const cy = dy / len;
      const reach = len / 3;
      /** Sideways offset that aims an end along dir, within the allowed bow. */
      const bow = (dir, sign) => {
        if (!dir) return 0;
        const ahead = (dir[0] * cx + dir[1] * cy) * sign;
        const side = -dir[0] * cy + dir[1] * cx;
        const want = (side / Math.max(ahead, 0.5)) * reach;
        return Math.max(-MAX_BOW, Math.min(MAX_BOW, want)) * 1.33;
      };
      const b0 = bow(d0, 1);
      const b1 = bow(d1, -1);
      fitter.add(x[from] + cx * reach - cy * b0, y[from] + cy * reach + cx * b0, 1);
      fitter.add(x[last] - cx * reach - cy * b1, y[last] - cy * reach + cx * b1, 1);
    }
    fitter.add(x[last], y[last], 0);
  }

  /** Is any corner of the pixel outline too far from the curve in the fitter? */
  strays(from, n, loop) {
    const { x: px, y: py } = this.trace;
    const { x, y, n: m } = this.fitter;
    const limit = this.look.limit * this.look.limit;
    // Walk the corners and the curve side by side. The curve is cut in quarters, which is far
    // finer than the limit.
    const { line } = this;
    line.length = 0;
    let penX = loop ? (x[m - 1] + x[0]) / 2 : x[0];
    let penY = loop ? (y[m - 1] + y[0]) / 2 : y[0];
    line.push(penX, penY);
    if (!loop && m > 2) {
      penX = (x[0] + x[1]) / 2;
      penY = (y[0] + y[1]) / 2;
      line.push(penX, penY);
    }
    for (let i = loop ? 0 : 1; i < (loop ? m : m - 1); i++) {
      const j = i + 1 === m ? 0 : i + 1;
      const endX = (x[i] + x[j]) / 2;
      const endY = (y[i] + y[j]) / 2;
      for (let t = 0.25; t < 1; t += 0.25) {
        const u = 1 - t;
        line.push(u * u * penX + 2 * u * t * x[i] + t * t * endX, u * u * penY + 2 * u * t * y[i] + t * t * endY);
      }
      line.push(endX, endY);
      penX = endX;
      penY = endY;
    }
    if (!loop) line.push(x[m - 1], y[m - 1]);

    const last = line.length - 4; // start of the last segment
    let at = 0;
    for (let k = 0; k < n; k++) {
      const cx = px[from + k];
      const cy = py[from + k];
      let best = Infinity;
      let bestAt = at;
      let travelled = 0;
      // Six pixels ahead, and past the present segment however long it is.
      for (let i = at; i <= last && (travelled < 6 || i <= at + 4); i += 2) {
        const d = distance2(cx, cy, line[i], line[i + 1], line[i + 2], line[i + 3]);
        if (d < best) {
          best = d;
          bestAt = i;
        }
        travelled += Math.abs(line[i + 2] - line[i]) + Math.abs(line[i + 3] - line[i + 1]);
      }
      if (best > limit) return true;
      at = bestAt;
    }
    return false;
  }

  /** Store what the fitter holds as the drawing of arc a. */
  keep(a) {
    const { x, y, n } = this.fitter;
    const need = (this.pointCount + n) * 2;
    if (need > this.points.length) {
      const bigger = new Float32Array(need * 2);
      bigger.set(this.points);
      this.points = bigger;
    }
    let at = this.pointCount * 2;
    this.start[a] = this.pointCount;
    this.length[a] = n;
    for (let i = 0; i < n; i++) {
      this.points[at++] = x[i];
      this.points[at++] = y[i];
    }
    this.pointCount += n;
  }

  /** @returns {{arcPoints: Float32Array, arcOffsets: Uint32Array}} */
  pack() {
    const { start, length, points } = this;
    const arcOffsets = new Uint32Array(length.length + 1);
    for (let a = 0; a < length.length; a++) arcOffsets[a + 1] = arcOffsets[a] + length[a];
    const arcPoints = new Float32Array(arcOffsets[length.length] * 2);
    for (let a = 0; a < length.length; a++) {
      arcPoints.set(points.subarray(start[a] * 2, (start[a] + length[a]) * 2), arcOffsets[a] * 2);
    }
    return { arcPoints, arcOffsets };
  }
}
