/**
 * The painting canvas (SPEC 7.2): shows a puzzle, lets it be moved and painted by touch, and keeps
 * two bitmaps up to date. The rules of painting are in game.js, those of touching in tap-rule.js,
 * how things look in renderer.js; this file puts them together.
 *
 * In the host, from the bottom up: the sheet (blank paper and its shadow), the overview (the whole
 * picture), a layer with the crisp bitmap and the spreading paint, the rings, the photo of a peek.
 * During a gesture they are only moved and scaled: no path and no number is drawn from the moment a finger
 * lands that does not paint. When the fingers pause or lift, the crisp one is drawn again, in slices, what is
 * on the screen first; the next gesture breaks that off.
 */
import {
  BEACON_MAX_LEFT, CRISP_MARGIN_PX, DOUBLE_TAP_MS, DOUBLE_TAP_PX, DPR_CAP, HINT_RADIUS_PX, LONG_PRESS_MS,
  MAX_ZOOM, OVERVIEW_MAX_PIXELS, TAP_SLOP_PX,
} from '../config.js';
import { createEmitter } from '../core/events.js';
import { createCanvas, releaseCanvas } from '../intake/image.js';
import { createEffects } from './anim.js';
import { createCamera } from './camera.js';
import { attachGestures } from './gestures.js';
import { createPuzzleIndex } from './puzzle-index.js';
import { createBitmap, createRenderer, wholeView } from './renderer.js';
import { createTapRule } from './tap-rule.js';

/** @typedef {import('../core/puzzle.js').Puzzle} Puzzle */
/** @typedef {import('./game.js').Game} Game */
/** @typedef {{x: number, y: number, scale: number}} ViewState the world point in the middle of the open area, and CSS px per world px */

const PADDING_PX = 16;
const GLIDE_MS = 420;
const MAX_CANVAS_SIDE = 4096;
const MAX_CANVAS_AREA = 4096 * 4096;
/** When a colour is chosen and it changes this many pieces or fewer, they are drawn at once. */
const RELIGHT_AT_ONCE = 40;
/** More fills than this in one frame, and drawing cell by cell is quicker. */
const PATCH_AT_ONCE = 150;
/**
 * Work per frame during a redraw, in pieces; it follows the speed of the machine. An iPad needs about 0.026 ms a piece
 * (10,000 shapes in 261 ms), so it starts near 10 ms there. The drawing happens after the script, often in another
 * process, and shows only as a late next frame: hence LATE and EARLY, the gap between two frames. The script itself
 * stops at SLICE_MS.
 */
const SLICE = { start: 400, min: 120, max: 2400 };
const LATE_MS = 20;
const EARLY_MS = 18;
const SLICE_MS = 7;
/** Fingers that lie still this long have paused: the picture is drawn sharp under them. */
const PAUSE_MS = 120;
/** A pause that is noticed this much too late was noticed by a busy page: what the finger did since may still be on its way. */
const PAUSE_LATE_MS = 40;
/** A finger that only trembles moves the picture less than this from where it paused. */
const TREMBLE_PX = 2;
const TIMED = ['pointerdown', 'pointermove', 'pointerup', 'pointercancel', 'lostpointercapture'];

/**
 * @param {HTMLElement} host holds nothing but the view; bars are its siblings
 * @param {Puzzle} puzzle
 * @param {Game} game
 * @param {{photo?: Blob | null, insets?: Object, viewState?: ViewState | null}} [options] `photo` for
 *   setPeek; `insets` {top, right, bottom, left} in CSS px covered by bars; no `viewState` means fit
 * @throws an error with code 'memory' when there is no canvas to be had
 */
export function createPaintView(host, puzzle, game, { photo = null, insets = {}, viewState = null } = {}) {
  const { width: worldW, height: worldH, labelX, labelY, labelR } = puzzle;
  const { on, emit, clear: clearHandlers } = createEmitter();
  const index = createPuzzleIndex(puzzle);
  const renderer = createRenderer(puzzle, { index, filled: game.filled });
  const undo = []; // what destroy() has to take back
  const waiters = []; // of whenIdle
  const stats = { firstMs: 0, fullMs: 0, frames: 0, longestFrameMs: 0, sharpMs: 0, patchMs: 0, slice: 0 };

  let destroyed = false;
  let edges = tidy(insets);
  let nextEdges = null; // edges set while the host had no size
  let dpr = 1;
  let margin = 0; // CSS px round the viewport in the crisp bitmap
  let moving = false;
  let held = false; // a finger has just landed or moved: nothing is drawn until it pauses, paints or lifts
  let pauseTimer = 0;
  let still = { scale: 1, tx: 0, ty: 0 }; // the camera when `held` was last set
  let dragged = false; // the touch had become a pan or a pinch by the last event
  let peeking = false;
  let picture = null; // the <img> of a peek
  let frame = 0;
  let slice = SLICE.start;
  let lastFrame = 0; // time of the last frame that did redraw work, or 0
  let job = null; // the crisp redraw being timed
  let dirty = []; // pieces to draw again in the next frame
  let base = { scale: 1, tx: 0, ty: 0 }; // the camera the crisp bitmap was drawn for
  let emptied = false; // the crisp canvas was resized and holds nothing
  let overviewShown = false; // it has been whole once
  let solid = false; // it is whole, so there is no need of the sheet behind it
  let sheetHidden = false;

  // --- elements -------------------------------------------------------------------------------------

  const add = (parent, tag, style) => {
    const el = tag === 'canvas' ? createCanvas(1, 1) : document.createElement(tag);
    el.style.cssText = `position:absolute;left:0;top:0;transform-origin:0 0;will-change:transform;${style}`;
    parent.append(el);
    return el;
  };
  if (getComputedStyle(host).position === 'static') host.style.position = 'relative';
  const root = document.createElement('div');
  root.style.cssText = 'position:absolute;inset:0;overflow:hidden;contain:strict';
  const sheet = add(root, 'div', `background:${renderer.paper};`
    + 'box-shadow:0 0 0 1px rgba(255,255,255,.28),0 14px 44px rgba(0,0,0,.42),0 0 70px rgba(var(--light-rgb,255,255,255),.2)');
  const overviewCanvas = add(root, 'canvas', '');
  const layer = add(root, 'div', '');
  const crispCanvas = add(layer, 'canvas', 'will-change:auto');
  host.append(root);

  const camera = createCamera({
    worldW, worldH, viewW: host.clientWidth, viewH: host.clientHeight, maxScale: MAX_ZOOM, padding: PADDING_PX,
  });
  const overview = createBitmap(overviewCanvas, renderer, puzzle);
  const crisp = createBitmap(crispCanvas, renderer, puzzle);
  const effects = createEffects({
    layer, root,
    toScreen: camera.worldToScreen,
    getScale: () => camera.scale,
    place: (id) => ({ x: labelX[id], y: labelY[id], r: labelR[id] }),
  });

  // --- where things are -------------------------------------------------------------------------------

  const openMiddle = () => ({
    x: (edges.left + camera.viewW - edges.right) / 2,
    y: (edges.top + camera.viewH - edges.bottom) / 2,
  });

  /** The camera state that puts a world point in the middle of the open area. */
  function stateFor(x, y, wantedScale) {
    const scale = Math.min(camera.maxScale, Math.max(camera.minScale, wantedScale));
    const mid = openMiddle();
    return { scale, tx: mid.x - x * scale, ty: mid.y - y * scale };
  }

  function getViewState() {
    const mid = openMiddle();
    const { x, y } = camera.screenToWorld(mid.x, mid.y);
    return { x, y, scale: camera.scale };
  }

  /** Put every layer where the camera says. */
  function place() {
    const { scale, tx, ty } = camera;
    const move = (el, x, y, k) => { el.style.transform = `translate(${x}px,${y}px) scale(${k})`; };
    move(sheet, tx, ty, scale / camera.minScale);
    // Under a picture that fills the host the sheet cannot be seen, and some browsers paint it, wide shadow and all,
    // anew at every scale.
    const covered = solid && tx <= 0 && ty <= 0 && tx + worldW * scale >= camera.viewW && ty + worldH * scale >= camera.viewH;
    if (covered !== sheetHidden) {
      sheetHidden = covered;
      sheet.style.visibility = covered ? 'hidden' : '';
    }
    move(overviewCanvas, tx, ty, (scale * worldW * dpr) / overviewCanvas.width);
    const k = scale / base.scale;
    move(layer, tx - (base.tx + margin) * k, ty - (base.ty + margin) * k, k);
    if (picture) move(picture, tx, ty, scale);
  }

  // On whole device pixels the crisp bitmap is shown as it is, and after a pan it can be used again.
  const whole = (px) => Math.round(px * dpr) / dpr;

  /** Draw the crisp bitmap for the place where the camera is. */
  function sharpen() {
    moving = false;
    const { scale } = camera;
    const tx = whole(camera.tx);
    const ty = whole(camera.ty);
    if (emptied || !crisp.view || scale !== base.scale || tx !== base.tx || ty !== base.ty) {
      effects.rebase(tx - base.tx, ty - base.ty, scale === base.scale);
      base = { scale, tx, ty };
      const m = margin * dpr;
      // A canvas that was just resized is empty: nothing on it can be moved along or counts as done.
      const show = emptied ? crisp.reset : crisp.moveTo;
      emptied = false;
      show(
        { sx: scale * dpr, sy: scale * dpr, ox: Math.round(tx * dpr) + m, oy: Math.round(ty * dpr) + m, dpr },
        [m, m, m + camera.viewW * dpr, m + camera.viewH * dpr]);
      startJob();
    }
    place();
    wake();
  }

  /** The camera has come to rest, or was put somewhere. */
  function settle() {
    camera.set({ tx: whole(camera.tx), ty: whole(camera.ty) });
    sharpen();
    emit('rest', getViewState());
  }

  /** No drawing for now: a finger may be about to move the picture, or has just moved it. */
  function hold() {
    held = true;
    still = camera.get();
    clearTimeout(pauseTimer);
    const wait = (again) => {
      const due = performance.now() + PAUSE_MS;
      pauseTimer = setTimeout(() => { if (again && performance.now() - due > PAUSE_LATE_MS) wait(false); else goOn(); }, PAUSE_MS);
    };
    wait(true); // once more at most, or a page that is always busy would never draw
  }

  /** The finger has paused, paints, or is gone. */
  function goOn() {
    clearTimeout(pauseTimer);
    held = false;
    // Perhaps moved, and now still, but not at rest: the camera is left as it is, for the finger to go on from.
    // `moving` cannot tell: when a frame takes longer than the pause, onChange has not been sent yet.
    if (gestures.isHolding() && !destroyed) sharpen();
    wake();
  }

  /** Fit the canvases to the host. The middle of the open area stays where it was (ruling S7). */
  function layOut(newEdges = nextEdges) {
    const w = host.clientWidth;
    const h = host.clientHeight;
    if (destroyed) return;
    if (!(w > 0 && h > 0)) {
      nextEdges = newEdges; // for when the host shows
      return;
    }
    nextEdges = null;
    const ratio = Math.min(DPR_CAP, window.devicePixelRatio || 1);
    const sized = w === camera.viewW && h === camera.viewH && ratio === dpr && crisp.view;
    if (sized && !newEdges) return;
    gestures.stop();
    const fitted = Math.abs(camera.scale / camera.minScale - 1) < 1e-3;
    const kept = getViewState();
    edges = newEdges || edges;
    camera.setViewport(w, h, edges);
    if (!fitted) {
      camera.set(stateFor(kept.x, kept.y, kept.scale));
      camera.clamp();
    }
    sheet.style.width = `${worldW * camera.minScale}px`;
    sheet.style.height = `${worldH * camera.minScale}px`;
    if (!sized) {
      dpr = ratio;
      margin = CRISP_MARGIN_PX;
      const tooBig = () => Math.max(w, h) * dpr + 2 * margin * dpr > MAX_CANVAS_SIDE
        || (w + 2 * margin) * (h + 2 * margin) * dpr * dpr > MAX_CANVAS_AREA;
      while (margin > 0 && tooBig()) margin -= 8;
      crispCanvas.width = Math.min(MAX_CANVAS_SIDE, Math.round((w + 2 * margin) * dpr));
      crispCanvas.height = Math.min(MAX_CANVAS_SIDE, Math.round((h + 2 * margin) * dpr));
      crispCanvas.style.width = `${crispCanvas.width / dpr}px`;
      crispCanvas.style.height = `${crispCanvas.height / dpr}px`;
      emptied = true;
      effects.finish();
    }
    if (overview.view === null || overview.view.dpr !== dpr) {
      const k = Math.min(MAX_CANVAS_SIDE / Math.max(worldW, worldH), Math.sqrt(OVERVIEW_MAX_PIXELS / (worldW * worldH)));
      overviewCanvas.width = Math.max(1, Math.floor(worldW * k));
      overviewCanvas.height = Math.max(1, Math.floor(worldH * k));
      overviewCanvas.style.width = `${overviewCanvas.width / dpr}px`;
      overviewCanvas.style.height = `${overviewCanvas.height / dpr}px`;
      overview.reset(wholeView(puzzle, overviewCanvas.width, overviewCanvas.height, dpr));
      solid = false;
    }
    settle();
  }

  // --- drawing ----------------------------------------------------------------------------------------

  function wake() {
    if (!frame && !destroyed) frame = requestAnimationFrame(tick);
  }

  function startJob() {
    job = { start: performance.now(), first: 0, frames: 0, longest: 0 };
    lastFrame = 0;
    wake();
  }

  /** The whole picture is out of date, in both bitmaps. */
  function redrawAll() {
    dirty = dirty.filter((d) => d.spread);
    crisp.invalidate();
    overview.invalidate();
    startJob();
  }

  /** Draw the pieces that changed since the last frame. */
  function drawDirty() {
    if (dirty.length === 0) return;
    // During a gesture only new paint: a highlight can wait until the fingers pause.
    const list = moving || held ? dirty.filter((d) => d.spread) : dirty;
    dirty = moving || held ? dirty.filter((d) => !d.spread) : [];
    if (list.length === 0) return;
    if (!crisp.view) return; // the host has no size yet: everything is drawn when it gets one
    const started = performance.now();
    if (list.length > PATCH_AT_ONCE) {
      redrawAll();
      return;
    }
    const { view } = crisp;
    for (const { id, x, y, spread, crispOnly } of list) {
      const rect = renderer.pieceRect(view, id);
      if (spread && inView(rect)) {
        effects.spread({
          rect: rect.map((v, i) => Math.min([crispCanvas.width, crispCanvas.height][i % 2], Math.max(0, v))),
          view,
          draw: (ctx, at) => renderer.drawPiece(ctx, at, id, true),
          x: x * view.sx + view.ox,
          y: y * view.sy + view.oy,
          edge: wetEdge(id),
        });
      }
      crisp.patch(rect);
      if (!crispOnly) overview.patch(renderer.pieceRect(overview.view, id));
    }
    stats.patchMs = performance.now() - started;
  }

  function inView([x0, y0, x1, y1]) {
    const m = margin * dpr;
    return x1 > m && y1 > m && x0 < crispCanvas.width - m && y0 < crispCanvas.height - m;
  }

  /** The paint, half way to white. */
  function wetEdge(id) {
    const k = puzzle.regionColor[id] * 3;
    return `rgb(${[0, 1, 2].map((i) => Math.round(puzzle.palette[k + i] * 0.5 + 127)).join(',')})`;
  }

  /** Go on with the redraw for one frame. No vector drawing during a gesture, except new paint. */
  function drawSlice(now) {
    if (moving || held || !crisp.view || (crisp.done && overview.done)) {
      if (job && !job.heldAt) job.heldAt = now;
      lastFrame = 0;
      return;
    }
    if (job && job.heldAt) {
      job.start += Math.max(0, now - job.heldAt); // the time a finger held it up does not count
      job.heldAt = 0;
    }
    if (lastFrame) {
      const took = now - lastFrame;
      if (job) job.longest = Math.max(job.longest, took);
      slice = Math.min(SLICE.max, Math.max(SLICE.min, slice * (took > LATE_MS ? 0.75 : took < EARLY_MS ? 1.3 : 1)));
    }
    lastFrame = now;
    // Until it is whole for the first time, the overview comes right after the part one looks at.
    const until = performance.now() + SLICE_MS;
    let left = slice;
    const go = (bitmap, work) => { if (left > 0 && performance.now() < until) left -= bitmap.step(work, until); };
    if (!crisp.baseDone) go(crisp, left);
    if (!overviewShown) go(overview, left);
    if (crisp.baseDone) go(crisp, left);
    if (crisp.done) go(overview, left / 2);
    overviewShown = overviewShown || overview.done;
    if (overview.done && !solid) {
      solid = true;
      place();
    }
    if (job) {
      job.frames++;
      if (!job.first && crisp.baseDone) job.first = performance.now() - job.start;
      if (!job.sharp && crisp.nearDone) stats.sharpMs = job.sharp = performance.now() - job.start;
      if (crisp.done) {
        Object.assign(stats, {
          firstMs: job.first, fullMs: performance.now() - job.start, frames: job.frames, longestFrameMs: job.longest,
          slice: Math.round(slice),
        });
        job = null;
      }
    }
  }

  function tick(now) {
    frame = 0;
    drawDirty();
    drawSlice(now);
    if (effects.active) effects.tick(now);
    const drawing = !moving && !held && !(crisp.done && overview.done);
    const idle = !drawing && !effects.moving && dirty.length === 0 && !moving && !held && !gestures.isBusy();
    if (idle) for (const done of waiters.splice(0)) done();
    if (drawing || effects.active || (dirty.length > 0 && !moving && !held) || waiters.length > 0) wake();
  }

  // --- the game ---------------------------------------------------------------------------------------

  const syncLeft = () => renderer.setLeft(game.selectedColor < 0 ? Infinity : game.remaining(game.selectedColor));

  /** The unpainted pieces of a colour change their look. */
  function relight(...colors) {
    const { view } = crisp;
    if (!view) return;
    const found = [];
    for (const k of colors) {
      if (k < 0) continue;
      for (let i = index.colorStart[k]; i < index.colorStart[k + 1]; i++) {
        const id = index.colorPieces[i];
        if (game.filled[id]) continue;
        // By the piece's box: the number of a large piece may lie far off the canvas.
        const [x0, y0, x1, y1] = renderer.pieceRect(view, id);
        if (x1 > 0 && y1 > 0 && x0 < crispCanvas.width && y0 < crispCanvas.height) found.push(id);
      }
    }
    if (found.length <= RELIGHT_AT_ONCE) {
      for (const id of found) dirty.push({ id, crispOnly: true });
      overview.invalidate();
      wake();
    } else {
      redrawAll();
    }
  }

  let lit = game.selectedColor;
  renderer.select(lit);
  syncLeft();
  undo.push(
    game.on('fill', ({ regionId, x, y, remainingInColor }) => {
      renderer.touch(regionId);
      renderer.setLeft(remainingInColor);
      dirty.push({ id: regionId, x, y, spread: true });
      if (effects.hinted === regionId) effects.hint(-1);
      // From here on small pieces carry a beacon.
      if (remainingInColor === BEACON_MAX_LEFT) {
        for (let i = index.colorStart[lit]; i < index.colorStart[lit + 1]; i++) {
          if (!game.filled[index.colorPieces[i]]) dirty.push({ id: index.colorPieces[i] });
        }
      }
      wake();
    }),
    game.on('select', (event) => {
      rule.noteSelect(event, performance.now());
      if (event.color === lit) return;
      if (crisp.view) drawDirty(); // the last paint of the old colour peels off in its old look
      const before = lit;
      lit = event.color;
      renderer.select(lit);
      syncLeft();
      relight(before, lit);
    }),
    game.on('wrong', ({ regionId }) => {
      if (!crisp.view || moving) return;
      const rect = renderer.pieceRect(crisp.view, regionId);
      if (!inView(rect)) return;
      effects.shake(rect, crisp.view, (ctx, at) => renderer.drawPiece(ctx, at, regionId, false));
      wake();
    }),
    game.on('hint', ({ regionId }) => {
      effects.hint(regionId);
      wake();
    }),
    game.on('bulk', () => {
      renderer.touchAll();
      syncLeft();
      dirty = [];
      effects.finish();
      if (effects.hinted >= 0 && game.filled[effects.hinted]) effects.hint(-1);
      redrawAll();
    }),
    game.on('complete', () => {
      lit = -1;
      if (crisp.view) drawDirty();
      renderer.select(-1);
      wake();
    }),
  );

  // --- touch -------------------------------------------------------------------------------------------

  const rule = createTapRule({
    game, puzzle, getScale: () => camera.scale, toWorld: camera.screenToWorld, isPeeking: () => peeking,
  });

  /** Show what a touch did. */
  function show(result) {
    switch (result.type) {
      case 'stroke':
        emit('stroke', { count: result.count });
        break;
      case 'wrong':
        emit('wrongTap', { regionId: result.regionId, color: result.color, x: result.sx, y: result.sy });
        break;
      case 'pick':
        emit('pick', { regionId: result.regionId, color: result.color });
        break;
      case 'zoom': {
        const scale = Math.min(camera.maxScale, Math.max(camera.minScale, result.scale));
        const k = scale / camera.scale;
        emit('zoom', getViewState());
        gestures.animateTo({
          scale, tx: result.sx - (result.sx - camera.tx) * k, ty: result.sy - (result.sy - camera.ty) * k,
        }, GLIDE_MS);
        break;
      }
      case 'fit':
        emit('zoom', getViewState());
        view.fit(true);
        break;
      default:
    }
    return result;
  }

  // The times come from the events themselves: on a busy page they are handled late. These
  // listeners are added first, so they run before those of gestures.js.
  let ms = 0;
  const stamp = (e) => { ms = e.timeStamp; };
  for (const type of TIMED) host.addEventListener(type, stamp, true);
  undo.push(() => { for (const type of TIMED) host.removeEventListener(type, stamp, true); });

  const gestures = attachGestures(host, camera, {
    onChange(settled) {
      if (settled) {
        settle();
        return;
      }
      // A finger that rests lets the drawing go on, though the picture trembles with it.
      if (held || !gestures.isHolding()) moving = true;
      if (held && effects.moving) effects.finish(); // paint that still spreads is there already
      place();
      if (effects.active) wake();
      emit('move', getViewState());
    },
    shouldPaint: (x, y) => show(rule.land(x, y, ms)).handled,
    onPaintMove: (x, y) => show(rule.strokeMove(x, y, ms)),
    onPaintEnd: () => show(rule.strokeEnd(ms)),
    onTap: (x, y, e) => show(rule.tap(x, y, e.timeStamp)).handled,
    onSingleTap: (x, y) => show(rule.singleTap(x, y, performance.now())),
    onDoubleTap: (x, y) => show(rule.doubleTap(x, y, ms)),
    onLongPress: (x, y) => show(rule.longPress(x, y, performance.now())),
  }, { slopPx: TAP_SLOP_PX, longPressMs: LONG_PRESS_MS, doubleTapMs: DOUBLE_TAP_MS, doubleTapPx: DOUBLE_TAP_PX });

  // These come after those of gestures.js, which knows by now what the touch is and where the camera went.
  const landed = () => {
    dragged = gestures.isDragging();
    if (gestures.isHolding()) {
      hold();
      return;
    }
    if (gestures.isCoasting()) moving = true; // now, not with the first onChange: a slice would come before it
    if (held) goOn();
  };
  const stirred = () => {
    if (!gestures.isHolding()) return;
    const begins = gestures.isDragging() && !dragged; // the camera has not moved yet
    dragged = gestures.isDragging();
    const zoomed = Math.abs(camera.scale / still.scale - 1) * Math.max(camera.viewW, camera.viewH);
    if (Math.max(Math.abs(camera.tx - still.tx), Math.abs(camera.ty - still.ty), zoomed) > TREMBLE_PX || begins) hold();
  };
  host.addEventListener('pointermove', stirred);
  undo.push(() => host.removeEventListener('pointermove', stirred));
  const touchEnds = ['pointerdown', 'pointerup', 'pointercancel', 'lostpointercapture'];
  for (const type of touchEnds) host.addEventListener(type, landed);
  undo.push(() => { for (const type of touchEnds) host.removeEventListener(type, landed); });

  // --- the page ------------------------------------------------------------------------------------------

  const listen = (target, type, fn) => {
    target.addEventListener(type, fn);
    undo.push(() => target.removeEventListener(type, fn));
  };
  listen(document, 'visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      show(rule.strokeEnd(performance.now()));
      view.setPeek(false);
    } else {
      view.redraw();
    }
  });
  listen(window, 'pageshow', () => view.redraw());
  listen(window, 'resize', () => layOut()); // the device pixel ratio can change without the host's size
  for (const canvas of [crispCanvas, overviewCanvas]) listen(canvas, 'contextrestored', () => view.redraw());
  const observer = new ResizeObserver(() => layOut());
  observer.observe(host);
  undo.push(() => observer.disconnect());

  const view = {
    /** @param {{top?: number, right?: number, bottom?: number, left?: number}} next CSS px covered by bars */
    setInsets(next) {
      const e = tidy(next);
      const now = nextEdges || edges;
      if (['top', 'right', 'bottom', 'left'].some((side) => e[side] !== now[side])) layOut(e);
    },

    /** Show the whole picture. @param {boolean} animated */
    fit(animated) {
      const target = camera.targetFor({ x0: 0, y0: 0, x1: worldW, y1: worldH }, { marginPx: PADDING_PX });
      gestures.animateTo(target, animated ? GLIDE_MS : 0);
    },

    /** Glide until a piece is in the middle of the open area, large enough to hit. Never zooms out. */
    zoomToRegion(id) {
      const scale = Math.max(camera.scale, HINT_RADIUS_PX / labelR[id]);
      gestures.animateTo(stateFor(labelX[id], labelY[id], scale), GLIDE_MS);
    },

    getViewState,

    /** @param {ViewState} v */
    setViewState(v) {
      if (destroyed) return;
      gestures.stop();
      camera.set(stateFor(v.x, v.y, v.scale));
      camera.clamp();
      settle();
    },

    /** Show the photo in the picture's exact place while true. Without a photo nothing happens. */
    setPeek(want) {
      peeking = Boolean(want && photo);
      if (peeking && !picture) {
        picture = document.createElement('img');
        picture.alt = '';
        picture.draggable = false;
        picture.style.cssText = `position:absolute;left:0;top:0;width:${worldW}px;height:${worldH}px;max-width:none;`
          + 'transform-origin:0 0;pointer-events:none';
        picture.src = URL.createObjectURL(photo);
        root.append(picture);
      }
      if (picture) picture.style.display = peeking ? '' : 'none';
      place();
    },
    get peeking() { return peeking; },

    /** Ring these pieces once. @param {Iterable<number>} ids */
    pulse(ids) {
      const { x0, y0, x1, y1 } = camera.visibleWorldRect();
      effects.pulse(Array.from(ids).filter((id) => labelX[id] >= x0 && labelX[id] <= x1 && labelY[id] >= y0 && labelY[id] <= y1));
      wake();
    },

    /** Beacons drawn now. */
    get beaconCount() { return renderer.beacons(base.scale).length; },
    worldToHost: (x, y) => camera.worldToScreen(x, y),

    /** The piece's number position in viewport CSS px, for tests. */
    pieceToClient(id) {
      const p = camera.worldToScreen(labelX[id], labelY[id]);
      const box = host.getBoundingClientRect();
      return { x: box.left + host.clientLeft + p.x, y: box.top + host.clientTop + p.y };
    },

    /** The open area in world px. */
    visibleRect() {
      const a = camera.screenToWorld(edges.left, edges.top);
      const b = camera.screenToWorld(camera.viewW - edges.right, camera.viewH - edges.bottom);
      return { x0: a.x, y0: a.y, x1: b.x, y1: b.y };
    },

    /** Draw every canvas again from the puzzle. What is there stays until it is drawn over. */
    redraw() {
      if (destroyed || !crisp.view) return;
      renderer.refresh();
      solid = false; // iPadOS may have emptied it
      place();
      redrawAll();
    },

    /** Resolves when nothing moves and the full redraw pass is done, or the view is destroyed. */
    whenIdle: () => new Promise((resolve) => {
      if (destroyed) {
        resolve();
        return;
      }
      waiters.push(resolve);
      wake();
    }),

    on,

    /** Times of the last redraw, in ms, for the demo, tests and the speed line: sharpMs (all that is on the screen, with
     *  its numbers), firstMs, fullMs, frames, longestFrameMs, patchMs. */
    stats,

    destroy() {
      if (destroyed) return;
      destroyed = true;
      cancelAnimationFrame(frame);
      clearTimeout(pauseTimer);
      gestures.destroy();
      for (const back of undo.splice(0)) back();
      effects.destroy();
      releaseCanvas(crispCanvas);
      releaseCanvas(overviewCanvas);
      if (picture) URL.revokeObjectURL(picture.src);
      root.remove();
      clearHandlers();
      for (const done of waiters.splice(0)) done();
    },
  };

  layOut(edges);
  if (viewState) view.setViewState(viewState);
  return view;
}

function tidy({ top = 0, right = 0, bottom = 0, left = 0 } = {}) {
  return { top, right, bottom, left };
}
