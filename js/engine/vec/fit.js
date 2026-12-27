/**
 * Chooses the control points of one arc: few points, a curve that passes through the smoothed
 * outline, and the same area on either side as the pixel outline has.
 */

/** Stored coordinates are multiples of this, so they are exact in 32-bit floats. */
const GRID = 128;
/** Longest step between two control points, px. */
const MAX_STEP = 22;
/** Farthest the area correction may push a line sideways, px. */
const MAX_PUSH = 0.45;

/** Twice the signed area between the origin and the curve of rule 5 (exact for quadratics). */
export function doubledCurveArea(x, y, from, n, loop) {
  let sum = 0;
  let ax = loop ? (x[from + n - 1] + x[from]) / 2 : x[from];
  let ay = loop ? (y[from + n - 1] + y[from]) / 2 : y[from];
  const first = loop ? 0 : 1;
  const last = loop ? n : n - 1;
  for (let i = first; i < last; i++) {
    const j = from + (i + 1 === n ? 0 : i + 1);
    const cx = x[from + i];
    const cy = y[from + i];
    const bx = (cx + x[j]) / 2;
    const by = (cy + y[j]) / 2;
    if (!loop && i === 1) {
      const mx = (ax + cx) / 2;
      const my = (ay + cy) / 2;
      sum += ax * my - mx * ay;
      ax = mx;
      ay = my;
    }
    sum += ax * by - bx * ay + (2 / 3) * ((cx - ax) * (by - ay) - (bx - ax) * (cy - ay));
    ax = bx;
    ay = by;
  }
  if (!loop) {
    const ex = x[from + n - 1];
    const ey = y[from + n - 1];
    sum += ax * ey - ex * ay;
  }
  return sum;
}

/** Builds control points in `x`, `y` (0 .. n-1). One instance serves all arcs in turn. */
export class Fitter {
  constructor() {
    this.x = new Float64Array(512);
    this.y = new Float64Array(512);
    /** How freely the area correction may move each point: 0 for corners and ends. */
    this.free = new Float64Array(512);
    this.n = 0;
    this.saveX = new Float64Array(512);
    this.saveY = new Float64Array(512);
    this.along = new Float64Array(512);
    this.step = new Float64Array(512);
    this.upper = new Float64Array(512);
  }

  reset() {
    this.n = 0;
  }

  reserve(more) {
    const need = this.n + more;
    if (need <= this.x.length) return;
    for (const key of ['x', 'y', 'free', 'saveX', 'saveY', 'upper']) {
      const bigger = new Float64Array(need * 2);
      bigger.set(this[key]);
      this[key] = bigger;
    }
  }

  add(x, y, free) {
    this.reserve(1);
    this.x[this.n] = x;
    this.y[this.n] = y;
    this.free[this.n++] = free;
  }

  /**
   * How far apart control points may sit along the smooth line s[from .. from+n-1], and from
   * that the running total of control points in `along`. Steps shrink in tight bends and change
   * gradually, which keeps the spline from bulging where a long step meets a short one.
   * @returns {number} the total
   */
  measure(sx, sy, from, n, loop, fineness) {
    if (n + 1 > this.along.length) {
      this.along = new Float64Array(n * 2 + 2);
      this.step = new Float64Array(n * 2 + 2);
    }
    const { along, step } = this;
    const reach = Math.min(3, Math.max(1, (n - 1) >> 2));
    for (let k = 0; k < n; k++) {
      let i = k - reach;
      let j = k + reach;
      if (loop) {
        i = (i + n) % n;
        j %= n;
      } else if (i < 0 || j >= n) {
        const r = Math.min(k, n - 1 - k);
        i = k - r;
        j = k + r;
      }
      let limit = MAX_STEP;
      if (i !== j) {
        const ax = sx[from + i];
        const ay = sy[from + i];
        const bx = sx[from + j];
        const by = sy[from + j];
        const cx = sx[from + k];
        const cy = sy[from + k];
        const bend = 4 * Math.sqrt((ax - 2 * cx + bx) ** 2 + (ay - 2 * cy + by) ** 2);
        const chord = (bx - ax) ** 2 + (by - ay) ** 2;
        if (bend * MAX_STEP > chord * 0.05) {
          const radius = chord / bend;
          limit = Math.min(MAX_STEP, 0.85 * radius, Math.sqrt(7 * radius));
        }
      }
      step[k] = Math.max(1, limit / fineness);
    }
    if (!loop && n > 2) {
      step[0] = step[1];
      step[n - 1] = step[n - 2];
    }
    const gap = (k, l) => Math.sqrt((sx[from + k] - sx[from + l]) ** 2 + (sy[from + k] - sy[from + l]) ** 2);
    for (let lap = loop ? 2 : 1; lap > 0; lap--) {
      for (let k = 1; k < n; k++) step[k] = Math.min(step[k], step[k - 1] + 0.45 * gap(k, k - 1));
      if (loop) step[0] = Math.min(step[0], step[n - 1] + 0.45 * gap(0, n - 1));
      for (let k = n - 2; k >= 0; k--) step[k] = Math.min(step[k], step[k + 1] + 0.45 * gap(k, k + 1));
      if (loop) step[n - 1] = Math.min(step[n - 1], step[0] + 0.45 * gap(0, n - 1));
    }
    along[0] = 0;
    for (let k = 1; k < n; k++) along[k] = along[k - 1] + (gap(k, k - 1) * 2) / (step[k] + step[k - 1]);
    if (loop) along[n] = along[n - 1] + (gap(0, n - 1) * 2) / (step[0] + step[n - 1]);
    return along[loop ? n : n - 1];
  }

  /**
   * Add the control points for a smooth line between two pinned ends (the ends are not added).
   * @param {number[]|null} startDir unit direction in which the line must leave its first point
   * @param {number[]|null} endDir unit direction from the last point back into the line
   * @param {number} least fewest points to add; a line that returns to its start needs four
   */
  addOpen(sx, sy, from, n, fineness, tolerance, startDir, endDir, least) {
    const base = this.n;
    const last = from + n - 1;
    let finer = fineness;
    for (let round = 0; ; round++) {
      const total = this.measure(sx, sy, from, n, false, finer);
      // With a single point a long line that has to lie beside its ends would sag to a V.
      const count = Math.max(least, n > 8 ? 2 : 1, Math.round(total + 0.2));
      this.n = base;
      this.reserve(count + 2);
      this.sample(sx, sy, from, n, false, total, count);
      this.n = base + count;
      const { x, y } = this;
      // The sampled points become targets; solve for control points whose curve passes them.
      this.saveX.set(x.subarray(base, base + count));
      this.saveY.set(y.subarray(base, base + count));
      this.solveOpen(base, 0, count, sx[from], sy[from], sx[last], sy[last]);
      this.aim(base, count, sx[from], sy[from], sx[last], sy[last], startDir, endDir);
      if (round === 3 || this.jointError(sx, sy, from, n, false, base, count, total) <= tolerance) break;
      finer *= 1.4;
    }
  }

  /** Add the control points for a closed smooth line. */
  addLoop(sx, sy, from, n, fineness, tolerance) {
    const base = this.n;
    let finer = fineness;
    for (let round = 0; ; round++) {
      const total = this.measure(sx, sy, from, n, true, finer);
      const count = Math.max(4, Math.round(total));
      this.n = base;
      this.reserve(count + 2);
      this.sample(sx, sy, from, n, true, total, count);
      this.n = base + count;
      const { x, y } = this;
      const tx = this.saveX;
      const ty = this.saveY;
      tx.set(x.subarray(base, base + count));
      ty.set(y.subarray(base, base + count));
      // Each sweep cuts the error by more than 5, so this is exact to well under 1/GRID px.
      for (let sweep = 0; sweep < 12; sweep++) {
        for (let i = 0; i < count; i++) {
          const p = base + (i + count - 1) % count;
          const q = base + (i + 1) % count;
          x[base + i] = (8 * tx[i] - x[p] - x[q]) / 6;
          y[base + i] = (8 * ty[i] - y[p] - y[q]) / 6;
        }
      }
      if (round === 3 || this.jointError(sx, sy, from, n, true, base, count, total) <= tolerance) break;
      finer *= 1.4;
    }
  }

  /** Points of the smooth line at (i + 1/2) / count of the way, into x, y from this.n on. */
  sample(sx, sy, from, n, loop, total, count) {
    const { along, x, y, free } = this;
    const lastK = loop ? n : n - 1;
    for (let i = 0, k = 1; i < count; i++) {
      const at = ((i + 0.5) / count) * total;
      while (k < lastK && along[k] < at) k++;
      const t = (at - along[k - 1]) / (along[k] - along[k - 1] || 1);
      const p = from + k - 1;
      const q = from + (k === n ? 0 : k);
      x[this.n + i] = sx[p] + t * (sx[q] - sx[p]);
      y[this.n + i] = sy[p] + t * (sy[q] - sy[p]);
      free[this.n + i] = 1;
    }
  }

  /** Solve P[i-1] + 6 P[i] + P[i+1] = 8 target[i] for i in [lo, hi) given the points outside. */
  solveOpen(base, lo, hi, x0, y0, x1, y1) {
    const { x, y, saveX, saveY, upper } = this;
    let px = x0;
    let py = y0;
    let u = 0;
    for (let i = lo; i < hi; i++) {
      const m = 1 / (6 - u);
      u = m;
      upper[i] = m;
      px = (8 * saveX[i] - px) * m;
      py = (8 * saveY[i] - py) * m;
      x[base + i] = px;
      y[base + i] = py;
    }
    let nx = x1;
    let ny = y1;
    for (let i = hi - 1; i >= lo; i--) {
      nx = x[base + i] - upper[i] * nx;
      ny = y[base + i] - upper[i] * ny;
      x[base + i] = nx;
      y[base + i] = ny;
    }
  }

  /** Turn the two ends into the wanted directions and let the points between follow. */
  aim(base, count, x0, y0, x1, y1, startDir, endDir) {
    if (count < 2 || (!startDir && !endDir)) return;
    const { x, y } = this;
    const turn = (i, ex, ey, dir) => {
      if (!dir) return false;
      const reach = (x[i] - ex) * dir[0] + (y[i] - ey) * dir[1];
      if (reach < 0.4) return false;
      const dx = ex + reach * dir[0] - x[i];
      const dy = ey + reach * dir[1] - y[i];
      if (dx * dx + dy * dy > 0.8) return false;
      x[i] += dx;
      y[i] += dy;
      this.free[i] = count > 3 ? 0 : 0.5;
      return true;
    };
    const a = turn(base, x0, y0, startDir) ? 1 : 0;
    const b = turn(base + count - 1, x1, y1, endDir) ? 1 : 0;
    if (count - a - b < 1 || a + b === 0) return;
    this.solveOpen(base, a, count - b,
      a ? x[base] : x0, a ? y[base] : y0,
      b ? x[base + count - 1] : x1, b ? y[base + count - 1] : y1);
  }

  /** Largest distance between the joints of the curve and the smooth line. */
  jointError(sx, sy, from, n, loop, base, count, total) {
    const { along, x, y } = this;
    const lastK = loop ? n : n - 1;
    let worst = 0;
    for (let i = 1, k = 1; i < count; i++) {
      const at = (i / count) * total;
      while (k < lastK && along[k] < at) k++;
      const mx = (x[base + i - 1] + x[base + i]) / 2;
      const my = (y[base + i - 1] + y[base + i]) / 2;
      const q = from + (k === n ? 0 : k);
      const d = distance2(mx, my, sx[from + k - 1], sy[from + k - 1], sx[q], sy[q]);
      if (d > worst) worst = d;
    }
    return Math.sqrt(worst);
  }

  /**
   * Push the whole line sideways a little so that the area beside it is the wanted one. The ends
   * of every arc are fixed, so when all arcs do this, every piece keeps its exact pixel area.
   * @param {number} target doubled area, as doubledCurveArea counts it
   */
  matchArea(loop, target) {
    const { x, y, free, saveX, saveY, n } = this;
    saveX.set(x.subarray(0, n));
    saveY.set(y.subarray(0, n));
    const push = (t) => {
      for (let i = 0; i < n; i++) {
        if (free[i] === 0) continue;
        const p = i > 0 ? i - 1 : loop ? n - 1 : 0;
        const q = i + 1 < n ? i + 1 : loop ? 0 : n - 1;
        const dx = saveX[q] - saveX[p];
        const dy = saveY[q] - saveY[p];
        const len = Math.sqrt(dx * dx + dy * dy) || 1;
        x[i] = saveX[i] - (t * free[i] * dy) / len;
        y[i] = saveY[i] + (t * free[i] * dx) / len;
      }
      return doubledCurveArea(x, y, 0, n, loop);
    };
    // The area is a quadratic in the push, so three samples give it exactly.
    const a0 = push(0);
    const a1 = push(0.25);
    const a2 = push(-0.25);
    const slope = (a1 - a2) * 2;
    const curve = (a1 + a2 - 2 * a0) * 8;
    if (slope === 0) {
      push(0);
      return;
    }
    let t = (target - a0) / slope;
    for (let i = 0; i < 3; i++) t = (target - a0 - curve * t * t) / slope;
    t = t > MAX_PUSH ? MAX_PUSH : t < -MAX_PUSH ? -MAX_PUSH : t || 0;
    push(t);
  }

  /** Round to the storage grid and keep everything inside the picture. */
  settle(width, height) {
    const { x, y, n } = this;
    for (let i = 0; i < n; i++) {
      x[i] = Math.min(width, Math.max(0, Math.round(x[i] * GRID) / GRID));
      y[i] = Math.min(height, Math.max(0, Math.round(y[i] * GRID) / GRID));
    }
  }
}

/** Squared distance from a point to a line segment. */
export function distance2(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  let t = len2 > 0 ? ((px - ax) * dx + (py - ay) * dy) / len2 : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  const ex = px - ax - t * dx;
  const ey = py - ay - t * dy;
  return ex * ex + ey * ey;
}
