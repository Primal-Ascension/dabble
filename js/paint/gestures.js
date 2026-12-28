/**
 * Touch, mouse and trackpad gestures for the paint screen. Moves a camera (camera.js) and reports
 * taps, long presses and paint strokes. Knows nothing about pieces or drawing.
 *
 * Timing of `onChange`: the camera itself is updated inside each pointer event, but `onChange(false)`
 * is sent from the next animation frame, so at most once a frame however many events arrive.
 *
 * Put buttons and bars beside `el`, not inside it: every touch that lands in `el` is captured.
 *
 * Taps: for one `onTap` that did not return true, exactly one of `onSingleTap` and `onDoubleTap` follows, unless
 * `destroy()` comes first.
 *
 * Pen and palm: while a pen is down, every touch is ignored until that touch has lifted, also if the pen lifts
 * first. A pen that lands while touches are down cancels their gesture, as `pointercancel` would, and takes over.
 * A pinch needs two pointers of type `touch`; a second pointer of any other pair is ignored.
 *
 * @typedef {object} GestureHandlers
 * @property {(settled: boolean) => void} [onChange] the camera changed. `false` while moving, `true` once at rest.
 *   At rest includes a paint stroke that has stopped a moving picture, although its finger is still down.
 * @property {(sx: number, sy: number, event: PointerEvent) => boolean | void} [onTap] at the point first touched.
 *   Return true for "handled": the double tap is not armed and no onSingleTap follows. Not sent for the second tap
 *   of a double tap, nor for a touch that was a paint stroke.
 * @property {(sx: number, sy: number) => void} [onSingleTap] same point as its onTap. Sent once, when that tap can no
 *   longer become a double tap: `doubleTapMs` after it lifted, or as soon as the next touch rules it out.
 * @property {(sx: number, sy: number) => void} [onDoubleTap] sent when the second tap lifts
 * @property {(sx: number, sy: number) => void} [onLongPress]
 * @property {(sx: number, sy: number) => boolean} [shouldPaint] asked once, when a first finger lands
 * @property {(sx: number, sy: number) => void} [onPaintStart]
 * @property {(sx: number, sy: number) => void} [onPaintMove]
 * @property {() => void} [onPaintEnd]
 *
 * @typedef {object} GestureOptions
 * @property {number} [slopPx] movement that still counts as holding still (10)
 * @property {number} [longPressMs] (450)
 * @property {number} [doubleTapMs] first tap's release to second tap's landing (300)
 * @property {number} [doubleTapPx] (30)
 */

import { createFlickMeter, stepAxis, stepScale } from './camera.js';

// What the fingers are doing.
const IDLE = 0;
const PRESS = 1; // one finger down, could still be a tap, a long press or a pan
const HELD = 2; // the long press has been reported
const PAN = 3;
const PINCH = 4;
const PAINT = 5;

// What the animation loop is doing.
const STILL = 0;
const COAST = 1; // inertia, and springing back from a limit
const GLIDE = 2; // animateTo

const NONE = -1; // no pointer
const MIN_PINCH_PX = 24; // closer fingers would make the scale explode
const WHEEL_IDLE_MS = 160;
const COAST_STEP_MS = 16;

const STYLES = {
  'touch-action': 'none',
  'user-select': 'none',
  '-webkit-user-select': 'none',
  '-webkit-touch-callout': 'none',
  '-webkit-tap-highlight-color': 'transparent',
};

const limitAbs = (v, max) => Math.max(-max, Math.min(max, v));
const easeOut = (t) => 1 - (1 - t) ** 3;

/**
 * Attach the gestures to an element whose top left corner is the camera's screen origin.
 *
 * @param {HTMLElement} el
 * @param {ReturnType<typeof import('./camera.js').createCamera>} camera
 * @param {GestureHandlers} handlers
 * @param {GestureOptions} [opts]
 */
export function attachGestures(el, camera, handlers, opts = {}) {
  const { slopPx = 10, longPressMs = 450, doubleTapMs = 300, doubleTapPx = 30 } = opts;
  // Asked afresh each time: WebKit only updates an existing query list when it draws a frame.
  const reduceMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  let mode = IDLE;
  let destroyed = false;

  // Fingers. The first is the one that pans, taps and paints.
  let id1 = NONE;
  let type1 = ''; // pointerType of the first; the second is always a touch
  let x1 = 0;
  let y1 = 0;
  let id2 = NONE;
  let x2 = 0;
  let y2 = 0;
  let downX = 0;
  let downY = 0;
  let downTime = 0;
  let holdTimer = 0;
  // An onTap that still owes its onSingleTap or onDoubleTap, and when and where it was.
  let tapOpen = false;
  let tapTimer = 0;
  let tapTime = 0;
  let tapX = 0;
  let tapY = 0;
  let originX = 0;
  let originY = 0;

  // Where the picture would be with no resistance. The camera shows this bent by the limits.
  let rawTx = 0;
  let rawTy = 0;
  // Pinch: the world point held between the fingers, and the scale and spread it started from.
  let holdX = 0;
  let holdY = 0;
  let startScale = 1;
  let startDist = 1;
  let midX = 0;
  let midY = 0;

  const flick = createFlickMeter();

  // The one animation loop.
  let motion = STILL;
  let frame = 0;
  let lastTick = 0;
  let velX = 0;
  let velY = 0;
  let velZ = 0;
  const from = { scale: 1, tx: 0, ty: 0 };
  const to = { scale: 1, tx: 0, ty: 0 };
  const step = { pos: 0, vel: 0 };
  let glideStart = 0;
  let glideMs = 0;
  let wheelTimer = 0;

  // dirty: an onChange(true) is owed. unsent: an onChange(false) is waiting for the next frame.
  let dirty = false;
  let unsent = false;

  const shown = { scale: camera.scale, tx: camera.tx, ty: camera.ty };
  const legal = { scale: 1, tx: 0, ty: 0 };

  // ---- reporting -----------------------------------------------------------------------------

  function show(scale, tx, ty) {
    if (scale === camera.scale && tx === camera.tx && ty === camera.ty) return;
    shown.scale = scale;
    shown.tx = tx;
    shown.ty = ty;
    camera.set(shown);
    markChanged();
  }

  function markChanged() {
    dirty = true;
    unsent = true;
    requestTick();
  }

  function requestTick() {
    if (!frame && !destroyed) frame = requestAnimationFrame(tick);
  }

  function dropTick() {
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
  }

  function reportSettled() {
    if (!dirty) return;
    dirty = false;
    unsent = false;
    dropTick();
    handlers.onChange?.(true);
  }

  function tick(now) {
    frame = 0;
    if (motion === COAST) coastStep(now);
    else if (motion === GLIDE) glideStep(now);
    if (destroyed) return;
    if (unsent) {
      unsent = false;
      handlers.onChange?.(false);
    }
    if (motion !== STILL) requestTick();
  }

  /** End of all movement: hard limits, then the final report. */
  function comeToRest() {
    motion = STILL;
    // A stroke does not move the camera, so the picture may be redrawn crisp under it.
    if (mode !== IDLE && mode !== PAINT) return;
    if (dirty) camera.clamp();
    reportSettled();
  }

  // ---- inertia and spring-back ---------------------------------------------------------------

  /** Real time passes even when frames are dropped, so a slow frame is worked off in small steps. */
  function coastStep(now) {
    let left = Math.min(2000, now - lastTick);
    lastTick = Math.max(lastTick, now);
    for (; left > 0 && motion === COAST; left -= COAST_STEP_MS) coastBy(Math.min(COAST_STEP_MS, left));
  }

  function coastBy(dt) {
    const s0 = camera.scale;
    stepScale(s0, camera.minScale, camera.maxScale, velZ, dt, step);
    const s = step.pos;
    velZ = step.vel;
    const k = s / s0;
    let tx = midX - (midX - camera.tx) * k;
    let ty = midY - (midY - camera.ty) * k;
    stepAxis(tx, camera.limitTx(tx, s), velX, dt, step);
    tx = step.pos;
    velX = step.vel;
    stepAxis(ty, camera.limitTy(ty, s), velY, dt, step);
    ty = step.pos;
    velY = step.vel;
    show(s, tx, ty);

    const resting = Math.abs(velX) < 0.01 && Math.abs(velY) < 0.01 && Math.abs(velZ) < 2e-5;
    if (resting && isNearlyLegal(0.3)) comeToRest();
  }

  function isNearlyLegal(px) {
    camera.nearestLegal(camera, midX, midY, legal);
    return Math.abs(Math.log(legal.scale / camera.scale)) < 5e-4
      && Math.abs(legal.tx - camera.tx) < px && Math.abs(legal.ty - camera.ty) < px;
  }

  /** The last finger has gone. Coast, spring back, or simply stop. */
  function release(time, withInertia) {
    if (motion !== STILL || !dirty) return; // a handler has already started a glide, or nothing moved
    velX = velY = velZ = 0;
    if (withInertia && !reduceMotion()) {
      flick.measure(time);
      velX = flick.vx;
      velY = flick.vy;
      velZ = flick.vz;
    }

    // Already stretched past a limit: do not throw it further out.
    camera.nearestLegal(camera, midX, midY, legal);
    if ((camera.tx - legal.tx) * velX > 0) velX = 0;
    if ((camera.ty - legal.ty) * velY > 0) velY = 0;
    if ((camera.scale - legal.scale) * velZ > 0) velZ = 0;

    const moving = velX !== 0 || velY !== 0 || velZ !== 0;
    if (!moving && isNearlyLegal(0.01)) {
      comeToRest();
    } else if (reduceMotion()) {
      show(legal.scale, legal.tx, legal.ty);
      comeToRest();
    } else {
      motion = COAST;
      lastTick = performance.now();
      requestTick();
    }
  }

  // ---- animateTo -----------------------------------------------------------------------------

  function glideStep(now) {
    const t = Math.max(0, (now - glideStart) / glideMs);
    if (t >= 1) {
      finishGlide();
      return;
    }
    const e = easeOut(t);
    const s = from.scale * Math.exp(Math.log(to.scale / from.scale) * e);
    // Tying the translation to the scale keeps one screen point still, so zooms do not swerve.
    const span = to.scale - from.scale;
    const k = Math.abs(span) > 1e-3 * from.scale ? (s - from.scale) / span : e;
    show(s, from.tx + (to.tx - from.tx) * k, from.ty + (to.ty - from.ty) * k);
  }

  function finishGlide() {
    show(to.scale, to.tx, to.ty);
    dirty = true; // the end of a glide is always reported, even if it had nowhere to go
    comeToRest();
  }

  /**
   * Glide to a camera state, e.g. from `camera.targetFor`. The target is first pulled inside the
   * camera's limits. Any touch that moves the camera takes over.
   * @param {{scale: number, tx: number, ty: number}} target
   * @param {number} [ms]
   */
  function animateTo(target, ms = 350) {
    if (destroyed) return;
    endWheel();
    camera.nearestLegal(target, camera.viewW / 2, camera.viewH / 2, to);
    if (!(ms > 0) || reduceMotion()) {
      finishGlide();
      return;
    }
    from.scale = camera.scale;
    from.tx = camera.tx;
    from.ty = camera.ty;
    glideStart = performance.now();
    glideMs = ms;
    motion = GLIDE;
    requestTick();
  }

  /** Stop inertia or a glide where it is. */
  function stop() {
    const wasMoving = motion !== STILL || wheelTimer !== 0;
    endWheel();
    if (wasMoving) comeToRest();
  }

  // ---- panning and pinching ------------------------------------------------------------------

  /** Read the unresisted position back from the camera, so a finger can take over with no jump. */
  function readRaw() {
    const lx = camera.limitTx(camera.tx);
    const ly = camera.limitTy(camera.ty);
    rawTx = lx + camera.unrubber(camera.tx - lx);
    rawTy = ly + camera.unrubber(camera.ty - ly);
    shown.scale = camera.scale;
    shown.tx = camera.tx;
    shown.ty = camera.ty;
  }

  /** True when someone else (a rotation, a glide) moved the camera since our last move. */
  function movedByOthers() {
    return camera.scale !== shown.scale || camera.tx !== shown.tx || camera.ty !== shown.ty;
  }

  function showRaw(scale) {
    const lx = camera.limitTx(rawTx, scale);
    const ly = camera.limitTy(rawTy, scale);
    show(scale, lx + camera.rubber(rawTx - lx), ly + camera.rubber(rawTy - ly));
  }

  function pan(dx, dy, time) {
    if (motion !== STILL || movedByOthers()) readRaw();
    motion = STILL;
    rawTx += dx;
    rawTy += dy;
    flick.add(time, dx, dy, 0);
    showRaw(camera.scale);
  }

  function startPinch() {
    readRaw();
    midX = (x1 + x2) / 2;
    midY = (y1 + y2) / 2;
    startDist = Math.max(MIN_PINCH_PX, Math.hypot(x2 - x1, y2 - y1));
    startScale = camera.unrubberScale(camera.scale);
    holdX = (midX - rawTx) / camera.scale;
    holdY = (midY - rawTy) / camera.scale;
  }

  function pinch(time) {
    if (motion !== STILL || movedByOthers()) startPinch();
    motion = STILL;
    const mx = (x1 + x2) / 2;
    const my = (y1 + y2) / 2;
    const ratio = Math.max(MIN_PINCH_PX, Math.hypot(x2 - x1, y2 - y1)) / startDist;
    const s = camera.rubberScale(startScale * ratio);
    flick.add(time, mx - midX, my - midY, Math.log(s / camera.scale));
    midX = mx;
    midY = my;
    rawTx = mx - holdX * s;
    rawTy = my - holdY * s;
    showRaw(s);
  }

  // ---- pointers ------------------------------------------------------------------------------

  function clearHold() {
    clearTimeout(holdTimer);
    holdTimer = 0;
  }

  function onHold() {
    holdTimer = 0;
    if (mode !== PRESS) return;
    mode = HELD;
    closeTap();
    if (!destroyed) handlers.onLongPress?.(downX, downY);
  }

  function forgetTap() {
    clearTimeout(tapTimer);
    tapTimer = 0;
    tapOpen = false;
  }

  /** The last tap, if it is still open, can no longer become a double tap. */
  function closeTap() {
    if (!tapOpen) return;
    forgetTap();
    handlers.onSingleTap?.(tapX, tapY);
  }

  function paintTo(x, y) {
    if (mode !== PAINT || (x === x1 && y === y1)) return;
    x1 = x;
    y1 = y;
    handlers.onPaintMove?.(x, y);
  }

  function readOrigin() {
    const rect = el.getBoundingClientRect();
    originX = rect.left + el.clientLeft;
    originY = rect.top + el.clientTop;
  }

  function onPointerDown(e) {
    const type = e.pointerType;
    if (type === 'mouse' && e.button !== 0) return;
    if (id1 !== NONE) {
      // Each type has one primary pointer at a time, so a new one of the type we hold proves a lost release.
      const lost = e.isPrimary && type === type1;
      if (lost || (type === 'pen' && type1 === 'touch')) dropAll(e.timeStamp);
      // A pointer refused here stays unknown, so all it does until it lifts is ignored.
      else if (id2 !== NONE || e.pointerId === id1 || type !== 'touch' || type1 !== 'touch') return;
    }

    readOrigin();
    const x = e.clientX - originX;
    const y = e.clientY - originY;
    if (id1 === NONE && tapOpen) {
      const second = e.timeStamp - tapTime <= doubleTapMs && Math.hypot(x - tapX, y - tapY) <= doubleTapPx;
      if (second) clearTimeout(tapTimer); // undecided until this touch shows what it is
      else closeTap();
    }
    if (destroyed) return;
    try {
      el.setPointerCapture(e.pointerId);
    } catch {
      // The pointer is already gone (or synthetic). The gesture still works without capture.
    }
    endWheel();
    motion = STILL;

    if (id1 !== NONE) {
      id2 = e.pointerId;
      x2 = x;
      y2 = y;
      clearHold();
      const wasPainting = mode === PAINT;
      mode = PINCH;
      startPinch();
      flick.add(e.timeStamp, 0, 0, 0);
      if (wasPainting) handlers.onPaintEnd?.();
      closeTap();
      return;
    }

    id1 = e.pointerId;
    type1 = type;
    x1 = downX = midX = x;
    y1 = downY = midY = y;
    downTime = e.timeStamp;
    flick.reset();
    if (handlers.shouldPaint?.(x, y)) {
      mode = PAINT;
      closeTap();
      if (destroyed) return;
      handlers.onPaintStart?.(x, y);
      // This touch stopped the picture mid-flight: let it be redrawn crisp under the stroke.
      if (mode === PAINT && motion === STILL && isNearlyLegal(0.3)) comeToRest();
    } else {
      mode = PRESS;
      holdTimer = setTimeout(onHold, longPressMs);
    }
  }

  function onPointerMove(e) {
    const id = e.pointerId;
    if (id === NONE || (id !== id1 && id !== id2)) return;
    const x = e.clientX - originX;
    const y = e.clientY - originY;

    if (mode === PAINT) {
      // Points between frames matter here: a quick swipe must not skip small pieces.
      const all = e.getCoalescedEvents ? e.getCoalescedEvents() : null;
      if (all) {
        for (let i = 0; i < all.length; i++) paintTo(all[i].clientX - originX, all[i].clientY - originY);
      }
      paintTo(x, y);
      return;
    }

    if (id === id2) {
      x2 = x;
      y2 = y;
      pinch(e.timeStamp);
      return;
    }
    if (mode === PINCH) {
      x1 = x;
      y1 = y;
      pinch(e.timeStamp);
      return;
    }
    const dx = x - x1;
    const dy = y - y1;
    // Kept up to date inside the slop too: a second finger may land and start its pinch from here.
    x1 = x;
    y1 = y;
    if (mode === PAN) {
      pan(dx, dy, e.timeStamp);
    } else if (Math.hypot(x - downX, y - downY) > slopPx) {
      // The pan starts from here, not from where the finger landed, so nothing jumps.
      clearHold();
      mode = PAN;
      motion = STILL;
      readRaw();
      flick.add(e.timeStamp, 0, 0, 0);
      closeTap();
    }
  }

  /** One finger has left, by a normal release or not. */
  function lift(id, time, released) {
    if (id2 !== NONE) {
      // The other finger carries on as a pan from exactly where it is.
      if (id === id1) {
        id1 = id2;
        x1 = x2;
        y1 = y2;
      }
      id2 = NONE;
      mode = PAN;
      return;
    }
    const was = mode;
    id1 = NONE;
    mode = IDLE;
    clearHold();
    if (was === PAINT) handlers.onPaintEnd?.();
    if (!destroyed) release(time, released && was === PAN);
  }

  function dropAll(time) {
    if (id2 !== NONE) lift(id2, time, false);
    if (id1 !== NONE) lift(id1, time, false);
    closeTap();
  }

  function onPointerUp(e) {
    const id = e.pointerId;
    if (id === NONE || (id !== id1 && id !== id2)) return;
    const x = e.clientX - originX;
    const y = e.clientY - originY;
    if (mode === PAINT) paintTo(x, y);
    else if (mode === PAN && (x !== x1 || y !== y1)) {
      pan(x - x1, y - y1, e.timeStamp);
      x1 = x;
      y1 = y;
    }

    const still = mode === PRESS && Math.hypot(x - downX, y - downY) <= slopPx;
    const late = e.timeStamp - downTime >= longPressMs; // the timer was held up by a busy page
    lift(id, e.timeStamp, true);
    if (destroyed) return;

    if (!still) {
      closeTap();
    } else if (late) {
      closeTap();
      if (!destroyed) handlers.onLongPress?.(downX, downY);
    } else if (tapOpen) {
      // Still open, so this touch landed in time and near enough.
      forgetTap();
      handlers.onDoubleTap?.(downX, downY);
    } else if (handlers.onTap?.(downX, downY, e) !== true && !destroyed) {
      tapOpen = true;
      tapTime = e.timeStamp;
      tapX = downX;
      tapY = downY;
      // Counted from now, not from the time stamp: on a busy page the second touch may still be queued.
      tapTimer = setTimeout(closeTap, doubleTapMs);
    }
  }

  function onPointerCancel(e) {
    const id = e.pointerId;
    if (id === NONE || (id !== id1 && id !== id2)) return;
    // A child losing its automatic touch capture to `el` bubbles up here and is not a loss.
    if (e.type === 'lostpointercapture' && e.target !== el) return;
    lift(id, e.timeStamp, false);
    closeTap();
  }

  // ---- wheel ---------------------------------------------------------------------------------

  function endWheel() {
    clearTimeout(wheelTimer);
    wheelTimer = 0;
  }

  function onWheelIdle() {
    wheelTimer = 0;
    if (motion === STILL) comeToRest();
  }

  function onWheel(e) {
    e.preventDefault();
    if (id1 !== NONE || e.deltaY === 0) return;
    motion = STILL;
    if (!wheelTimer) readOrigin();
    const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? camera.viewH : 1;
    // A trackpad pinch arrives as ctrl+wheel with small deltas; a mouse notch is about 100.
    const power = e.ctrlKey
      ? limitAbs(e.deltaY * unit, 30) * 0.01
      : limitAbs(e.deltaY * unit, 200) * 0.002;
    const s = camera.scale;
    const tx = camera.tx;
    const ty = camera.ty;
    camera.zoomAt(e.clientX - originX, e.clientY - originY, Math.exp(-power));
    camera.clamp();
    if (camera.scale !== s || camera.tx !== tx || camera.ty !== ty) markChanged();
    endWheel();
    wheelTimer = setTimeout(onWheelIdle, WHEEL_IDLE_MS);
  }

  // ---- wiring --------------------------------------------------------------------------------

  function prevent(e) {
    if (e.cancelable) e.preventDefault();
  }

  const active = { passive: false };
  const listeners = [
    ['pointerdown', onPointerDown],
    ['pointermove', onPointerMove],
    ['pointerup', onPointerUp],
    ['pointercancel', onPointerCancel],
    ['lostpointercapture', onPointerCancel],
    ['wheel', onWheel],
    // Safari's own pinch, the callout menu, the text loupe and double-tap page zoom.
    ['gesturestart', prevent],
    ['gesturechange', prevent],
    ['gestureend', prevent],
    ['touchstart', prevent],
    ['contextmenu', prevent],
    ['dblclick', prevent],
    ['selectstart', prevent],
    ['dragstart', prevent],
  ];
  const oldStyles = {};
  for (const name of Object.keys(STYLES)) {
    oldStyles[name] = el.style.getPropertyValue(name);
    el.style.setProperty(name, STYLES[name]);
  }
  for (const [type, fn] of listeners) el.addEventListener(type, fn, active);

  return {
    animateTo,
    stop,
    /** True while a finger is down or the camera is moving by itself. */
    isBusy() {
      return id1 !== NONE || motion !== STILL || wheelTimer !== 0;
    },
    /** True while a finger is on the picture and does not paint: it may move the camera at any moment. */
    isHolding() { return id1 !== NONE && mode !== PAINT; },
    /** True from the first pan or pinch of a touch on, also before the camera has moved. */
    isDragging() { return mode === PAN || mode === PINCH; },
    /** True while the camera moves by itself, also before the first onChange of that movement. */
    isCoasting() { return motion !== STILL; },
    /** Remove every listener, timer and frame. No handler is called afterwards. */
    destroy() {
      destroyed = true;
      motion = STILL;
      mode = IDLE;
      id1 = id2 = NONE;
      dropTick();
      clearHold();
      forgetTap();
      endWheel();
      for (const [type, fn] of listeners) el.removeEventListener(type, fn, active);
      for (const name of Object.keys(oldStyles)) el.style.setProperty(name, oldStyles[name]);
    },
  };
}
