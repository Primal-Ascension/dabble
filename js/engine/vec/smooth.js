/**
 * Turns the pixel staircase of an arc into a smooth line: a smoothing spline that is told how
 * far it may leave the lattice corners it came from.
 */

/** Weight that nails a point down. */
const PIN = 1e7;
/**
 * Weight of the points next to a pinned end, nearest first. The pin is a lattice corner, up to
 * half a pixel off the true line; trusting its neighbours less lets the line glide to it
 * instead of making a hook.
 */
const NEAR_END = [0.05, 0.12, 0.25, 0.4, 0.6, 0.8];

/**
 * Work space for the smoother. One is shared by all arcs, so there is no allocation per arc.
 */
export class Smoother {
  constructor() {
    this.resize(256);
  }

  resize(n) {
    this.size = n;
    for (const key of ['px', 'py', 'w', 'bend', 'd', 'e', 'f', 'qx', 'qy']) this[key] = new Float64Array(n);
  }

  /**
   * Minimise sum w|q - p|^2 + sum bend|second difference of q|^2 over n points already placed in
   * px, py, w and bend. The matrix has five diagonals, so this takes linear time.
   */
  solve(n) {
    const { px, py, w, bend, d, e, f, qx, qy } = this;
    // LDL^T: d is the diagonal, e and f the first and second subdiagonals of L.
    for (let i = 0; i < n; i++) {
      const b0 = i > 0 ? bend[i - 1] : 0;
      const b1 = bend[i];
      const b2 = i + 1 < n ? bend[i + 1] : 0;
      const a0 = w[i] + b0 + 4 * b1 + b2;
      const a1 = -2 * (b1 + b2); // to i + 1
      const a2 = b2; // to i + 2
      const e1 = i > 0 ? e[i - 1] : 0;
      const f1 = i > 0 ? f[i - 1] : 0;
      const f2 = i > 1 ? f[i - 2] : 0;
      const d1 = i > 0 ? d[i - 1] : 0;
      const d2 = i > 1 ? d[i - 2] : 0;
      d[i] = a0 - e1 * e1 * d1 - f2 * f2 * d2;
      e[i] = (a1 - e1 * f1 * d1) / d[i];
      f[i] = a2 / d[i];
      qx[i] = w[i] * px[i] - (i > 0 ? e1 * qx[i - 1] : 0) - (i > 1 ? f2 * qx[i - 2] : 0);
      qy[i] = w[i] * py[i] - (i > 0 ? e1 * qy[i - 1] : 0) - (i > 1 ? f2 * qy[i - 2] : 0);
    }
    for (let i = n - 1; i >= 0; i--) {
      qx[i] /= d[i];
      qy[i] /= d[i];
      if (i + 1 < n) {
        qx[i] -= e[i] * qx[i + 1];
        qy[i] -= e[i] * qy[i + 1];
      }
      if (i + 2 < n) {
        qx[i] -= f[i] * qx[i + 2];
        qy[i] -= f[i] * qy[i + 2];
      }
    }
  }

  /**
   * A line that is nearly level or upright shows up as long runs with a single pixel step
   * between them, too far apart for the usual stiffness to iron out. Between two such runs the
   * line can only be nearly straight, so make it much stiffer there.
   */
  stiffenSteps(total, stiffness) {
    const { px, py, bend } = this;
    let before = 0; // length of the run that ends where the step starts
    let run = 0;
    let runX = 0;
    let runY = 0;
    let stepAt = -1; // a single step waiting for the run after it
    let stepDir = 0;
    let beforeX = 0;
    let beforeY = 0;
    const close = (end) => {
      // The run just finished ends at point `end`. Does it continue the one before the step?
      if (stepAt >= 0 && runX === beforeX && runY === beforeY) {
        const m = Math.min(before, run);
        if (m >= 5) {
          const stiff = stiffness * Math.min(80, (m / 3) ** 3);
          for (let i = Math.max(0, stepAt - m); i <= Math.min(total - 1, stepAt + 1 + m); i++) {
            if (stiff > bend[i]) bend[i] = stiff;
          }
        }
      }
      if (run === 1) {
        // A step; what matters next is the run before it.
        stepAt = end - 1;
        stepDir = 1;
      } else {
        stepAt = -1;
        stepDir = 0;
        before = run;
        beforeX = runX;
        beforeY = runY;
      }
    };
    for (let i = 1; i < total; i++) {
      const dx = px[i] - px[i - 1];
      const dy = py[i] - py[i - 1];
      if (dx === runX && dy === runY) {
        run++;
        continue;
      }
      if (run > 0) close(i - 1);
      run = 1;
      runX = dx;
      runY = dy;
    }
    if (run > 0 && stepDir === 1) close(total - 1);
  }

  /**
   * Smooth n points in place of the staircase. Where the result strays more than maxDev from a
   * point, that point pulls harder and the solve is repeated.
   * @param {ArrayLike<number>} x
   * @param {ArrayLike<number>} y
   * @param {number} from first point
   * @param {number} n
   * @param {boolean} loop the points form a closed loop
   * @param {number} stiffness weight of bending; wavelengths under about 6 * stiffness^(1/4) go
   * @param {number} maxDev
   * @param {boolean} steps iron out single steps between long runs (see stiffenSteps)
   * @param {Float64Array} outX results go to outX[from .. from+n-1]
   * @param {Float64Array} outY
   * @returns {boolean} whether every point ended up within maxDev
   */
  run(x, y, from, n, loop, stiffness, maxDev, steps, outX, outY) {
    // A loop is unrolled with a lap-over at both ends, long enough for the ends not to matter.
    const pad = loop ? Math.ceil(10 * Math.sqrt(Math.sqrt(stiffness)) + 4) : 0;
    const total = n + 2 * pad;
    if (total > this.size) this.resize(total * 2);
    const { px, py, w, bend, qx, qy } = this;
    for (let i = 0; i < total; i++) {
      const k = loop ? (((i - pad) % n) + n) % n : i;
      px[i] = x[from + k];
      py[i] = y[from + k];
      w[i] = 1;
      bend[i] = stiffness;
    }
    if (steps) this.stiffenSteps(total, stiffness);
    bend[0] = 0;
    bend[total - 1] = 0;
    if (!loop) {
      for (let i = 0; i < NEAR_END.length && 2 * i + 2 < total; i++) {
        w[i + 1] = NEAR_END[i];
        w[total - 2 - i] = NEAR_END[i];
      }
      w[0] = PIN;
      w[total - 1] = PIN;
    }

    const limit = maxDev * maxDev;
    // Against the extra stiffness many rounds would win only by copying the staircase.
    const lastRound = steps ? 1 : 4;
    let strayed = false;
    for (let round = 0; ; round++) {
      this.solve(total);
      strayed = false;
      for (let i = 0; i < total; i++) {
        const dx = qx[i] - px[i];
        const dy = qy[i] - py[i];
        if (dx * dx + dy * dy > limit) {
          // The points beside it help, or the line would turn sharply at this one.
          w[i] *= 3;
          if (i > 0) w[i - 1] *= 2;
          if (i + 1 < total) w[i + 1] *= 2;
          strayed = true;
        }
      }
      if (!strayed || round === lastRound) break;
    }
    for (let k = 0; k < n; k++) {
      outX[from + k] = qx[pad + k];
      outY[from + k] = qy[pad + k];
    }
    if (!loop) {
      outX[from] = x[from];
      outY[from] = y[from];
      outX[from + n - 1] = x[from + n - 1];
      outY[from + n - 1] = y[from + n - 1];
    }
    return !strayed;
  }
}
