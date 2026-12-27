/**
 * Pan-and-zoom camera for the paint screen. Pure maths, no DOM.
 *
 *     screen = world * scale + (tx, ty)      (screen in CSS px, world in working pixels)
 *
 * "Open area" below means the viewport minus the insets, i.e. the part no bar covers.
 *
 * What limits what:
 *   - `set` and `panBy` write exactly what they are given.
 *   - `zoomAt` keeps the scale between minScale and maxScale, but leaves the translation alone
 *     so the anchor really stays put. Call `clamp()` afterwards for the edges.
 *   - `clamp`, `fit`, `setViewport` and `targetFor` always end inside the hard limits.
 *
 * @typedef {{scale: number, tx: number, ty: number}} CameraState
 * @typedef {{x0: number, y0: number, x1: number, y1: number}} Rect
 * @typedef {{top?: number, right?: number, bottom?: number, left?: number}} Insets
 */

/** Slope of the resistance curve at the limit (the same feel as a native iPad scroll view). */
const RUBBER = 0.55;
/** Furthest the picture can be stretched past a scale limit, in ln(scale). About 1.5 times. */
const SCALE_STRETCH = 0.4;

/** Resistance: starts at slope RUBBER and never reaches `limit`. */
function resist(x, limit) {
  return (x * RUBBER * limit) / (limit + RUBBER * Math.abs(x));
}

/** Inverse of `resist`. Values at or past the asymptote are held just inside it. */
function unresist(y, limit) {
  const a = Math.min(Math.abs(y), limit * 0.98);
  return (Math.sign(y) * a * limit) / (RUBBER * (limit - a));
}

/**
 * Create a camera, already fitted to the view.
 *
 * @param {{worldW: number, worldH: number, viewW: number, viewH: number,
 *          maxScale?: number, padding?: number}} options
 */
export function createCamera({ worldW, worldH, viewW, viewH, maxScale = 12, padding = 16 }) {
  if (!(worldW > 0 && worldH > 0)) throw new RangeError('camera: the world needs a positive size');

  let scale = 1;
  let tx = 0;
  let ty = 0;
  let vw = Math.max(1, viewW);
  let vh = Math.max(1, viewH);
  let inTop = 0;
  let inRight = 0;
  let inBottom = 0;
  let inLeft = 0;
  let fitS = 1;
  const scratch = { scale: 1, tx: 0, ty: 0 };

  function computeFit() {
    // A view that is briefly tiny (mid-rotation, hidden) must still give a usable scale.
    const w = Math.max(1, vw - inLeft - inRight - 2 * padding);
    const h = Math.max(1, vh - inTop - inBottom - 2 * padding);
    fitS = Math.min(w / worldW, h / worldH);
  }

  // A very small picture can need more than maxScale just to fit.
  const maxS = () => Math.max(maxScale, fitS);
  const limitScale = (s) => Math.min(maxS(), Math.max(fitS, s));

  /**
   * Nearest legal translation on one axis. Smaller than the open area: centred. Larger: an edge
   * may come in as far as `padding`. That slack grows from zero with the overflow, so there is no
   * jump at the moment the picture outgrows the view.
   */
  function limitAxis(t, size, lo, hi) {
    const over = size - (hi - lo);
    if (over <= 0) return lo - over / 2;
    const slack = Math.min(padding, over);
    return Math.min(lo + slack, Math.max(hi - slack - size, t));
  }

  const limitTx = (t, s = scale) => limitAxis(t, worldW * s, inLeft, Math.max(inLeft + 1, vw - inRight));
  const limitTy = (t, s = scale) => limitAxis(t, worldH * s, inTop, Math.max(inTop + 1, vh - inBottom));

  /**
   * The legal state nearest to `state`. A scale that is out of range is corrected about the screen
   * point (sx, sy). Writes into `out` and returns it, so callers can avoid allocating.
   */
  function nearestLegal(state, sx, sy, out = { scale: 1, tx: 0, ty: 0 }) {
    const s = limitScale(state.scale);
    const k = s / state.scale;
    const x = sx - (sx - state.tx) * k;
    const y = sy - (sy - state.ty) * k;
    out.scale = s;
    out.tx = limitTx(x, s);
    out.ty = limitTy(y, s);
    return out;
  }

  function apply(state) {
    scale = state.scale;
    tx = state.tx;
    ty = state.ty;
  }

  function clamp() {
    scratch.scale = scale;
    scratch.tx = tx;
    scratch.ty = ty;
    apply(nearestLegal(scratch, vw / 2, vh / 2, scratch));
  }

  function fit() {
    scale = fitS;
    tx = limitTx(0, scale);
    ty = limitTy(0, scale);
  }

  const camera = {
    get scale() { return scale; },
    get tx() { return tx; },
    get ty() { return ty; },
    /** Smallest resting scale: the whole picture visible. */
    get minScale() { return fitS; },
    /** Largest resting scale. */
    get maxScale() { return maxS(); },
    get viewW() { return vw; },
    get viewH() { return vh; },
    get worldW() { return worldW; },
    get worldH() { return worldH; },

    /** Scale at which the whole picture is visible inside the padding and insets. */
    fitScale() { return fitS; },

    /** Show the whole picture, centred in the open area. */
    fit,

    /**
     * Change the viewport. The world point at the view centre stays there, as far as the limits
     * allow. A camera that was showing the whole picture goes on showing the whole picture.
     * @param {number} viewW CSS px
     * @param {number} viewH CSS px
     * @param {Insets} [insets] CSS px covered by bars; leave out to keep the present ones
     */
    setViewport(viewW, viewH, insets) {
      const wasFit = Math.abs(scale / fitS - 1) < 1e-3;
      const wx = (vw / 2 - tx) / scale;
      const wy = (vh / 2 - ty) / scale;
      vw = Math.max(1, viewW);
      vh = Math.max(1, viewH);
      if (insets) {
        inTop = insets.top || 0;
        inRight = insets.right || 0;
        inBottom = insets.bottom || 0;
        inLeft = insets.left || 0;
      }
      computeFit();
      if (wasFit) {
        fit();
        return;
      }
      scale = limitScale(scale);
      tx = vw / 2 - wx * scale;
      ty = vh / 2 - wy * scale;
      clamp();
    },

    /** Zoom by `factor`, keeping the world point under (sx, sy) where it is. */
    zoomAt(sx, sy, factor) {
      const k = limitScale(scale * factor) / scale;
      tx = sx - (sx - tx) * k;
      ty = sy - (sy - ty) * k;
      scale *= k;
    },

    /** Move the picture by a screen distance. */
    panBy(dx, dy) {
      tx += dx;
      ty += dy;
    },

    /** Write the state as given. Missing fields keep their value. */
    set(state) {
      if (state.scale > 0) scale = state.scale;
      if (state.tx !== undefined) tx = state.tx;
      if (state.ty !== undefined) ty = state.ty;
    },

    /** @returns {CameraState} a fresh copy */
    get() { return { scale, tx, ty }; },

    /** Pull the camera inside the hard limits. An illegal scale is corrected about the view centre. */
    clamp,

    nearestLegal,
    /** Nearest legal tx at scale `s`. */
    limitTx,
    /** Nearest legal ty at scale `s`. */
    limitTy,

    /**
     * Resistance while a finger drags past a limit: distance the finger has gone past it, in px,
     * to distance the picture shows past it. Odd, increasing, and never as much as half the view.
     */
    rubber(x) { return resist(x, Math.min(vw, vh) / 2); },
    /** Inverse of `rubber`, for picking up a picture that is already past a limit. */
    unrubber(y) { return unresist(y, Math.min(vw, vh) / 2); },
    /** The same resistance for the scale: the pinched scale in, the scale to show out. */
    rubberScale(raw) {
      const s = limitScale(raw);
      return s * Math.exp(resist(Math.log(raw / s), SCALE_STRETCH));
    },
    /** Inverse of `rubberScale`. */
    unrubberScale(shown) {
      const s = limitScale(shown);
      return s * Math.exp(unresist(Math.log(shown / s), SCALE_STRETCH));
    },

    /** @returns {{x: number, y: number}} */
    worldToScreen(x, y) { return { x: x * scale + tx, y: y * scale + ty }; },
    /** @returns {{x: number, y: number}} */
    screenToWorld(sx, sy) { return { x: (sx - tx) / scale, y: (sy - ty) / scale }; },

    /**
     * The world rectangle behind the whole viewport, bars included. It is not cut to the picture,
     * so it can reach outside 0..worldW and 0..worldH.
     * @returns {Rect}
     */
    visibleWorldRect() {
      return { x0: -tx / scale, y0: -ty / scale, x1: (vw - tx) / scale, y1: (vh - ty) / scale };
    },

    /**
     * The state that centres a world rectangle in the open area, as large as the margin, the given
     * maxScale and the camera's own limits allow. Does not move the camera.
     * @param {Rect} rect
     * @param {{maxScale?: number, marginPx?: number}} [options]
     * @returns {CameraState}
     */
    targetFor(rect, { maxScale: cap = Infinity, marginPx = 24 } = {}) {
      const openW = vw - inLeft - inRight;
      const openH = vh - inTop - inBottom;
      const w = Math.max(1e-6, rect.x1 - rect.x0);
      const h = Math.max(1e-6, rect.y1 - rect.y0);
      const s = limitScale(Math.min(
        Math.max(1, openW - 2 * marginPx) / w,
        Math.max(1, openH - 2 * marginPx) / h,
        cap,
      ));
      return {
        scale: s,
        tx: limitTx(inLeft + openW / 2 - ((rect.x0 + rect.x1) / 2) * s, s),
        ty: limitTy(inTop + openH / 2 - ((rect.y0 + rect.y1) / 2) * s, s),
      };
    },
  };

  computeFit();
  fit();
  return camera;
}

// ---- movement after the fingers have gone --------------------------------------------------------
// Solved exactly for each time step, so 60 and 120 Hz screens feel the same. Results go into a
// caller-owned `out` ({pos, vel}) because these run every frame.

const VELOCITY_MS = 80;
const COAST_TAU = 325; // ms for a flick to lose 63% of its speed
const ZOOM_TAU = 110;
const SPRING = 0.014; // 1/ms, critically damped: back home in about 350 ms
const MIN_FLICK = 0.06; // px/ms; anything slower is the finger just lifting
const MAX_FLICK = 8;
const MIN_ZOOM_FLICK = 0.0006; // ln(scale)/ms
const MAX_ZOOM_FLICK = 0.008;

/** Critically damped spring: `e` is the distance past the limit. */
function springBack(e, v, dt, out) {
  const c = v + SPRING * e;
  const decay = Math.exp(-SPRING * dt);
  const next = (e + c * dt) * decay;
  // On reaching the limit, stop there instead of drifting on into the picture.
  const home = next * e <= 0;
  out.pos = home ? 0 : next;
  out.vel = home ? 0 : (v - SPRING * c * dt) * decay;
}

/**
 * One time step for one axis: coast while legal, spring back when past the limit.
 * @param {number} t translation, px
 * @param {number} limit nearest legal translation (equal to `t` when `t` is legal)
 * @param {number} v px/ms
 * @param {number} dt ms
 * @param {{pos: number, vel: number}} out
 */
export function stepAxis(t, limit, v, dt, out) {
  const e = t - limit;
  if (Math.abs(e) > 1e-6) {
    springBack(e, v, dt, out);
    out.pos += limit;
    return;
  }
  const decay = Math.exp(-dt / COAST_TAU);
  out.pos = t + v * COAST_TAU * (1 - decay);
  out.vel = v * decay;
}

/** The same for the scale. `v` is ln(scale) per ms. Coasting stops dead at a limit. */
export function stepScale(s, min, max, v, dt, out) {
  const limit = Math.min(max, Math.max(min, s));
  const e = Math.log(s / limit);
  if (Math.abs(e) > 1e-6) {
    springBack(e, v, dt, out);
    out.pos = limit * Math.exp(out.pos);
    return;
  }
  const decay = Math.exp(-dt / ZOOM_TAU);
  const next = s * Math.exp(v * ZOOM_TAU * (1 - decay));
  out.pos = Math.min(max, Math.max(min, next));
  out.vel = out.pos === next ? v * decay : 0;
}

/**
 * Release speed of a gesture, over its last 80 ms. Movement is added up rather than taken from
 * finger positions, so it stays continuous when a pinch turns into a pan.
 */
export function createFlickMeter() {
  const SIZE = 32; // a power of two
  const data = new Float64Array(SIZE * 4); // time, x, y, ln(scale)
  let count = 0;
  let x = 0;
  let y = 0;
  let z = 0;
  const at = (i) => (i & (SIZE - 1)) * 4;

  const meter = {
    vx: 0,
    vy: 0,
    vz: 0,
    reset() { count = 0; },
    /** Record movement since the last call. */
    add(time, dx, dy, dz) {
      x += dx;
      y += dy;
      z += dz;
      const i = at(count++);
      data[i] = time;
      data[i + 1] = x;
      data[i + 2] = y;
      data[i + 3] = z;
    },
    /** Set vx, vy (px/ms) and vz (ln(scale)/ms). Zero if the fingers had stopped before `now`. */
    measure(now) {
      meter.vx = meter.vy = meter.vz = 0;
      const newest = count - 1;
      const first = Math.max(0, count - SIZE);
      let oldest = newest;
      while (oldest > first && now - data[at(oldest - 1)] <= VELOCITY_MS) oldest--;
      if (oldest >= newest) return;
      const a = at(oldest);
      const b = at(newest);
      const dt = Math.max(8, now - data[a]);
      const vx = (data[b + 1] - data[a + 1]) / dt;
      const vy = (data[b + 2] - data[a + 2]) / dt;
      const vz = (data[b + 3] - data[a + 3]) / dt;
      const speed = Math.hypot(vx, vy);
      if (speed >= MIN_FLICK) {
        const keep = Math.min(1, MAX_FLICK / speed);
        meter.vx = vx * keep;
        meter.vy = vy * keep;
      }
      if (Math.abs(vz) >= MIN_ZOOM_FLICK) {
        meter.vz = Math.max(-MAX_ZOOM_FLICK, Math.min(MAX_ZOOM_FLICK, vz));
      }
    },
  };
  return meter;
}
