/**
 * Frame: crop, turn, and the spot to keep sharp (screens.md 2.2). The window keeps the shape of the
 * photo; the photo moves behind it. The arithmetic is in geometry.js.
 */
import { button, setUnavailable } from '../../components.js';
import { h, reducedMotion, setStyle } from '../../dom.js';
import {
  SPOT_MAX, SPOT_MIN, SPOT_START, WHOLE, carrySpot, contain, frameOf, frameText, isWhole, legalSpot, legalView,
  photoMatrix, smallestCrop, stretchedView, tidySpot, tidyView, turnSpot, turnView, viewOf,
} from './geometry.js';

/** Shape of the blank paper while the photo is not there yet. */
const BLANK_ASPECT = 4 / 3;
/** One press of an arrow key moves the spot, or changes its size, by this share. */
const KEY_STEP = 0.02;
const WHEEL_REST_MS = 200;
/** Two fingers this close would make the photo jump. */
const LEAST_SPREAD_PX = 24;

/**
 * @param {Object} options
 * @param {Object} options.ctx
 * @param {(framing: {frame: Object|null, focus: Object|null}) => void} options.onChange when a finger
 *   has lifted, a button was tapped or a key pressed
 * @param {() => void} options.onNext
 * @param {() => void} options.onChangePhoto
 * @returns {{el: HTMLElement, heading: HTMLElement, open: Function, layout: () => void, destroy: () => void}}
 */
export function createFrameStep({ ctx, onChange, onNext, onChangePhoto }) {
  const { t } = ctx;
  const ready = () => photo !== null;
  const tool = (key, icon, onTap, more = {}) => button({
    text: t(key), icon, testid: more.testid || key.replace('.', '-'), kind: more.kind || 'glass', size: more.size,
    onTap: () => { if (!more.whenReady || ready()) onTap(); },
  });

  const heading = h('h1', { testid: 'frame-title', tabindex: -1 }, t('frame.title'));
  const picture = h('img', { alt: '', draggable: 'false', class: 'frame-photo' });
  const rest = h('img', { alt: '', draggable: 'false', class: 'frame-photo' });
  const windowEl = h('div', { class: 'frame-window', testid: 'frame-window', role: 'group', label: t('frame.windowAria') }, picture);
  const restEl = h('div', { class: 'frame-rest', 'aria-hidden': true }, rest);
  const stage = h('div', { class: 'frame-stage paint-surface' }, restEl, windowEl);
  const help = h('p', { class: 'frame-help', testid: 'frame-help', 'aria-live': 'polite' }, t('frame.help'));
  const turn = tool('frame.turn', 'turn', turnPhoto, { whenReady: true });
  const reset = tool('frame.reset', 'fit', resetPhoto, { whenReady: true });
  const sharp = tool('frame.sharp', 'focus', toggleSpot, { whenReady: true });
  const change = tool('new.change', 'photo', onChangePhoto, { testid: 'frame-change', kind: 'quiet' });
  const next = tool('frame.next', 'arrow', onNext, { whenReady: true, kind: 'paint', size: 'l' });
  sharp.setAttribute('aria-pressed', 'false');
  const el = h('section', { class: 'step step-frame', hidden: true },
    heading, stage, help, h('div', { class: 'frame-tools' }, turn, reset, sharp, change), next);

  /** @type {{width: number, height: number}|null} size of the upright photo; null while it is loading */
  let photo = null;
  let smallest = 1;
  /** Where the photo is, never past its edges, and the spot. */
  let view = { ...WHOLE };
  let spot = null;
  let spotEl = null;
  let handleEl = null;
  /** The corner of the spot its handle sits on: right or left, below or above. */
  let handleAt = [1, 1];
  let size = { width: 1, height: 1 };

  // ---- drawing

  const aspect = () => {
    if (!photo) return BLANK_ASPECT;
    return view.turns % 2 ? photo.height / photo.width : photo.width / photo.height;
  };

  function layout() {
    if (el.hidden) return;
    const { clientWidth, clientHeight } = stage;
    size = contain(clientWidth - 8, clientHeight - 8, aspect());
    for (const box of [windowEl, restEl]) {
      setStyle(box, { width: `${size.width}px`, height: `${size.height}px` });
    }
    const upright = view.turns % 2 ? [size.height, size.width] : [size.width, size.height];
    for (const img of [picture, rest]) setStyle(img, { width: `${upright[0]}px`, height: `${upright[1]}px` });
    draw(view);
  }

  /** @param {Object} shown the view to draw, which may be stretched while a finger pulls */
  function draw(shown) {
    const matrix = photoMatrix(shown, size.width, size.height);
    picture.style.transform = matrix;
    rest.style.transform = matrix;
    windowEl.dataset.frame = frameText(tidyView(view));
    if (spot) drawSpot();
  }

  function drawSpot() {
    const short = Math.min(size.width, size.height);
    const r = spot.r * short;
    const x = spot.x * size.width;
    const y = spot.y * size.height;
    setStyle(spotEl, { left: `${x - r}px`, top: `${y - r}px`, width: `${2 * r}px`, height: `${2 * r}px` });
    const { x: fx, y: fy, r: fr } = tidySpot(spot);
    spotEl.dataset.focus = [fx, fy, fr].join(',');
    const percent = Math.round(fr * 100);
    handleEl.setAttribute('aria-valuenow', String(percent));
    handleEl.setAttribute('aria-valuetext', ctx.format.percent(percent, 100));
    // The handle leaves its corner only when that has gone past the window's edge.
    if (!touch || touch.kind !== 'size') {
      const reach = r * Math.SQRT1_2 + 12;
      if (x + handleAt[0] * reach > size.width || x + handleAt[0] * reach < 0) handleAt[0] = x > size.width / 2 ? -1 : 1;
      if (y + handleAt[1] * reach > size.height || y + handleAt[1] * reach < 0) handleAt[1] = y > size.height / 2 ? -1 : 1;
    }
    setStyle(handleEl, { left: `${(0.5 + handleAt[0] * Math.SQRT1_2 / 2) * 100}%`, top: `${(0.5 + handleAt[1] * Math.SQRT1_2 / 2) * 100}%` });
  }

  function putSpot(focus) {
    spot = focus;
    sharp.setAttribute('aria-pressed', String(Boolean(focus)));
    help.textContent = t(focus ? 'frame.sharpHelp' : 'frame.help');
    if (!focus) {
      if (spotEl) spotEl.remove();
      spotEl = handleEl = null;
      return;
    }
    if (!spotEl) {
      handleAt = [1, 1];
      handleEl = h('div', {
        class: 'frame-spot-size', testid: 'frame-spot-size', role: 'slider', tabindex: 0, label: t('frame.spotSize'),
        'aria-valuemin': SPOT_MIN * 100, 'aria-valuemax': SPOT_MAX * 100, onkeydown: sizeByKey,
      }, h('i'));
      spotEl = h('div', {
        class: 'frame-spot', testid: 'frame-spot', role: 'group', tabindex: 0, label: t('frame.spotAria'), onkeydown: moveByKey,
      }, handleEl);
      windowEl.append(spotEl);
    }
  }

  /** Something has been settled: draw it, and tell the screen. */
  function settle({ spring = false } = {}) {
    view = tidyView(view);
    if (spot) spot = tidySpot(spot);
    if (spring && !reducedMotion()) {
      stage.classList.add('is-springing');
      clearTimeout(springTimer);
      springTimer = setTimeout(() => stage.classList.remove('is-springing'), 400);
    }
    draw(view);
    updateButtons();
    onChange({ frame: frameOf(view), focus: spot && { ...spot } });
  }
  let springTimer = 0;

  function updateButtons() {
    for (const each of [turn, sharp, next]) setUnavailable(each, !photo);
    setUnavailable(reset, !photo || (isWhole(view) && !spot));
  }

  // ---- the tools

  function turnPhoto() {
    touch = null;
    view = turnView(view);
    if (spot) spot = turnSpot(spot);
    const before = size.width;
    layout();
    settle();
    if (reducedMotion() || !stage.animate) return;
    const from = { transform: `rotate(-90deg) scale(${before / size.height})` };
    for (const box of [windowEl, restEl]) box.animate([from, { transform: 'none' }], { duration: 340, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' });
  }

  function resetPhoto() {
    if (isWhole(view) && !spot) return;
    touch = null;
    const turned = view.turns !== 0;
    view = { ...WHOLE };
    putSpot(null);
    if (turned) layout();
    settle({ spring: !turned });
  }

  function toggleSpot() {
    touch = null;
    putSpot(spot ? null : { x: 0.5, y: 0.5, r: SPOT_START });
    settle();
  }

  const ARROWS = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

  function moveByKey(event) {
    const way = ARROWS[event.key];
    if (!way || event.target !== spotEl) return;
    event.preventDefault();
    spot = legalSpot({ x: spot.x + way[0] * KEY_STEP, y: spot.y + way[1] * KEY_STEP, r: spot.r });
    settle();
  }

  function sizeByKey(event) {
    const way = ARROWS[event.key];
    if (!way) return;
    event.preventDefault();
    event.stopPropagation();
    spot = legalSpot({ ...spot, r: spot.r + (way[0] - way[1]) * KEY_STEP });
    settle();
  }

  // ---- fingers

  /** Fingers that are down, by pointer id, in the order they landed. */
  const fingers = new Map();
  /** What they are doing: 'photo' (one finger or two), 'spot' or 'size', and how things were at its start. */
  let touch = null;

  const place = () => windowEl.getBoundingClientRect();

  function hold() {
    const [a, b] = [...fingers.values()];
    if (!b) return { x: a.x, y: a.y, spread: 0 };
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, spread: Math.max(LEAST_SPREAD_PX, Math.hypot(a.x - b.x, a.y - b.y)) };
  }

  function begin(kind) {
    const box = place();
    touch = { kind, box, from: hold(), view: { ...view }, spot: spot && { ...spot }, moved: false };
  }

  function follow() {
    const { kind, box, from, view: before, spot: spotBefore } = touch;
    const now = hold();
    const dx = (now.x - from.x) / box.width;
    const dy = (now.y - from.y) / box.height;
    touch.moved = touch.moved || now.x !== from.x || now.y !== from.y || now.spread !== from.spread;
    if (kind === 'spot') {
      spot = legalSpot({ x: spotBefore.x + dx, y: spotBefore.y + dy, r: spotBefore.r });
      drawSpot();
    } else if (kind === 'size') {
      const cx = box.left + spotBefore.x * box.width;
      const cy = box.top + spotBefore.y * box.height;
      const reach = Math.hypot(now.x - cx, now.y - cy) - Math.hypot(from.x - cx, from.y - cy);
      spot = legalSpot({ ...spotBefore, r: spotBefore.r + reach / Math.min(box.width, box.height) });
      drawSpot();
    } else {
      // The point of the photo that was between the fingers stays between them.
      const s = from.spread ? (before.s * from.spread) / now.spread : before.s;
      zoomTo(before, spotBefore, s, (from.x - box.left) / box.width, (from.y - box.top) / box.height, dx, dy);
    }
  }

  function zoomTo(before, spotBefore, s, fx, fy, dx = 0, dy = 0) {
    const raw = {
      turns: before.turns, s,
      x: before.x + fx * before.s - (fx + dx) * s,
      y: before.y + fy * before.s - (fy + dy) * s,
    };
    view = legalView(raw, smallest);
    if (spotBefore) spot = carrySpot(spotBefore, before, view);
    draw(reducedMotion() ? view : stretchedView(raw, view));
  }

  function down(event) {
    if (!photo || event.button > 0 || fingers.size >= 2 || (fingers.size === 1 && event.pointerType !== 'touch')) return;
    event.preventDefault(); // no mouse events afterwards, so nothing is dragged or takes the focus
    ctx.sound.unlock();
    try { stage.setPointerCapture(event.pointerId); } catch { /* a pointer that is gone already */ }
    stage.classList.remove('is-springing');
    fingers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (fingers.size === 2) begin('photo');
    else begin(handleEl && handleEl.contains(event.target) ? 'size' : spotEl && spotEl.contains(event.target) ? 'spot' : 'photo');
  }

  function move(event) {
    const finger = fingers.get(event.pointerId);
    if (!finger) return;
    finger.x = event.clientX;
    finger.y = event.clientY;
    if (touch) follow();
  }

  function up(event) {
    if (!fingers.delete(event.pointerId)) return;
    const { moved } = touch || {};
    if (fingers.size > 0) {
      // One of two fingers has gone: the other one carries on from here.
      if (moved) settle({ spring: true });
      begin('photo');
    } else {
      touch = null;
      if (moved) settle({ spring: true });
    }
  }

  let wheelTimer = 0;
  function wheel(event) {
    if (!photo) return;
    event.preventDefault();
    const box = place();
    const s = Math.min(1, Math.max(smallest, view.s * Math.exp(event.deltaY * 0.002)));
    zoomTo({ ...view }, spot && { ...spot }, s, (event.clientX - box.left) / box.width, (event.clientY - box.top) / box.height);
    clearTimeout(wheelTimer);
    wheelTimer = setTimeout(settle, WHEEL_REST_MS);
  }

  stage.addEventListener('pointerdown', down);
  stage.addEventListener('pointermove', move);
  stage.addEventListener('pointerup', up);
  stage.addEventListener('pointercancel', up);
  stage.addEventListener('wheel', wheel, { passive: false });
  updateButtons();
  windowEl.dataset.frame = frameText(view);

  return {
    el,
    heading,
    layout,

    /**
     * Show a photo with its framing.
     * @param {{url: string, width: number, height: number, sourceWidth: number, sourceHeight: number}|null}
     *   opened the whole photo, upright; null for blank paper
     * @param {{frame: Object|null, focus: Object|null}} [framing]
     */
    open(opened, { frame = null, focus = null } = {}) {
      photo = opened && { width: opened.width, height: opened.height };
      touch = null;
      view = viewOf(photo && frame);
      putSpot(photo && focus && { ...focus });
      if (opened) {
        smallest = smallestCrop(opened.sourceWidth, opened.sourceHeight);
        if (picture.getAttribute('src') !== opened.url) for (const img of [picture, rest]) img.src = opened.url;
      }
      for (const img of [picture, rest]) img.hidden = !opened;
      updateButtons();
      layout();
    },

    destroy() {
      clearTimeout(springTimer);
      clearTimeout(wheelTimer);
      for (const img of [picture, rest]) img.removeAttribute('src');
    },
  };
}
