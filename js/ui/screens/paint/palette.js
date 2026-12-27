/**
 * The palette bar (screens.md 4.3): one pot per colour. Finished pots go to the end of the row, so that
 * it always starts with work that is left to do.
 */
import { colorCss } from '../../../core/puzzle.js';
import { swatch } from '../../components.js';
import { h, reducedMotion, setData } from '../../dom.js';

/** A finished pot keeps its place this long, so that the painter sees it close. */
const KEEP_PLACE_MS = 1200;
/** After a finger has left the bar it may still be scrolling. */
const LET_GO_MS = 250;
/** Farther than this is a scroll, not a tap. */
const TAP_PX = 10;
/** Room for the fade beside the pot that is brought into view. */
const SIDE_PX = 58;
/** The pots change their width while the bar scrolls to one of them. */
const RESIZE_MS = 360;
const SLIDE = { duration: 420, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' };

/**
 * @param {number} count colours
 * @param {(k: number) => boolean} isPutAway true for a finished colour that has left its place
 * @returns {number[]} palette indexes in the order they stand
 */
export function rowOrder(count, isPutAway) {
  const all = Array.from({ length: count }, (_, k) => k);
  return [...all.filter((k) => !isPutAway(k)), ...all.filter(isPutAway)];
}

/**
 * @param {Object} options
 * @param {Object} options.ctx
 * @param {import('../../../core/puzzle.js').Puzzle} options.puzzle
 * @param {import('../../../paint/game.js').Game} options.game
 * @param {(k: number) => void} options.onTap any pot, finished or not
 */
export function createPalette({ ctx, puzzle, game, onTap }) {
  const { colorCount } = puzzle;
  let downAt = null; // where a finger or the mouse landed on the bar
  const pots = Array.from({ length: colorCount }, (_, k) => swatch({
    n: k + 1,
    color: colorCss(puzzle, k),
    onTap(event) {
      const dragged = downAt && event.detail > 0 && Math.hypot(event.clientX - downAt.x, event.clientY - downAt.y) > TAP_PX;
      if (!dragged) onTap(k);
    },
  }));
  const shown = new Array(colorCount).fill('');
  const scroller = h('div', { class: 'palette-scroll', role: 'toolbar', testid: 'palette', label: ctx.t('palette.aria') },
    pots.map((pot) => pot.el));
  const el = h('div', { class: 'palettebar glass' }, scroller);

  let selected = -2;
  let order = rowOrder(colorCount, () => false);
  const putAway = new Set();
  const due = new Set(); // finished, and their time is up
  const timers = new Set();
  let destroyed = false;

  const later = (fn, ms) => {
    const timer = setTimeout(() => { timers.delete(timer); fn(); }, ms);
    timers.add(timer);
  };

  // ---- Fingers on the bar. Touch events, because a pointer is canceled as soon as the bar scrolls ----

  const held = new Set();
  const lift = (name) => {
    if (held.delete(name) && held.size === 0) later(tidy, LET_GO_MS);
  };
  el.addEventListener('pointerdown', (event) => {
    downAt = { x: event.clientX, y: event.clientY };
    if (event.pointerType === 'mouse') held.add('mouse');
  }, true);
  const mouseUp = () => lift('mouse');
  window.addEventListener('pointerup', mouseUp);
  el.addEventListener('touchstart', (event) => { for (const touch of event.changedTouches) held.add(touch.identifier); }, { passive: true });
  for (const type of ['touchend', 'touchcancel']) {
    el.addEventListener(type, (event) => { for (const touch of event.changedTouches) lift(touch.identifier); }, { passive: true });
  }

  // ---- The row ----

  /** Move the pots whose time is up to the end, unless a finger is on the bar. */
  function tidy({ slide = true } = {}) {
    if (destroyed || due.size === 0 || held.size > 0) return;
    for (const k of due) putAway.add(k);
    due.clear();
    const next = rowOrder(colorCount, (k) => putAway.has(k));
    if (next.every((k, i) => k === order[i])) return;
    order = next;
    const animated = slide && !reducedMotion();
    const before = animated ? pots.map((pot) => pot.el.offsetLeft - scroller.scrollLeft) : null;
    // Only pots that are out of place are moved: moving one takes the focus from it.
    order.forEach((k, i) => { if (scroller.children[i] !== pots[k].el) scroller.insertBefore(pots[k].el, scroller.children[i]); });
    if (animated) {
      pots.forEach((pot, k) => {
        const by = before[k] - (pot.el.offsetLeft - scroller.scrollLeft);
        if (Math.abs(by) > 1) pot.el.animate([{ transform: `translateX(${by}px)` }, { transform: 'none' }], SLIDE);
      });
    }
    bringIntoView();
  }

  /** @param {number} k a colour that was just finished */
  function finish(k) {
    later(() => {
      if (!game.isColorDone(k)) return;
      due.add(k);
      tidy();
    }, KEEP_PLACE_MS);
  }

  // ---- What is in sight ----

  function place() {
    const { scrollLeft, scrollWidth, clientWidth } = scroller;
    setData(scroller, { moreBefore: scrollLeft > 2 || null, moreAfter: scrollLeft + clientWidth < scrollWidth - 2 || null });
    if (selected < 0) return;
    const pot = pots[selected].el;
    el.style.setProperty('--light-x', `${Math.round(pot.offsetLeft + pot.offsetWidth / 2 - scrollLeft)}px`);
  }

  function bringIntoView() {
    if (destroyed || selected < 0) return;
    const pot = pots[selected].el;
    const first = pot.offsetLeft - SIDE_PX;
    const last = pot.offsetLeft + pot.offsetWidth + SIDE_PX;
    const { scrollLeft, clientWidth, scrollWidth } = scroller;
    const wanted = first < scrollLeft ? first : last > scrollLeft + clientWidth ? last - clientWidth : scrollLeft;
    const left = Math.max(0, Math.min(scrollWidth - clientWidth, wanted));
    if (Math.abs(left - scrollLeft) > 1) scroller.scrollTo({ left, behavior: reducedMotion() ? 'auto' : 'smooth' });
    place();
  }

  scroller.addEventListener('scroll', place, { passive: true });
  const observer = new ResizeObserver(() => bringIntoView());
  observer.observe(scroller);

  return {
    el,

    /**
     * Show every pot as the game has it. Cheap when nothing changed.
     * @param {ArrayLike<number>} inView unpainted pieces in the open area, by colour
     */
    show(inView) {
      for (let k = 0; k < colorCount; k++) {
        const state = { left: game.remaining(k), total: game.countOf(k), selected: k === game.selectedColor, inView: inView[k] > 0 };
        const now = `${state.left} ${state.selected} ${state.inView}`;
        if (now !== shown[k]) pots[k].set(state);
        shown[k] = now;
      }
      if (selected === game.selectedColor) return;
      selected = game.selectedColor;
      bringIntoView();
      later(bringIntoView, RESIZE_MS);
    },

    finish,

    /** Colours that were finished without anybody watching: before the painting was opened, or in bulk. */
    settle() {
      for (let k = 0; k < colorCount; k++) if (game.isColorDone(k)) due.add(k);
      tidy({ slide: false });
    },

    /** @param {number} k @returns {{x: number, y: number}} its middle in the window, or the nearest point of the bar */
    middleOf(k) {
      const pot = pots[k].el.getBoundingClientRect();
      const bar = el.getBoundingClientRect();
      return { x: Math.min(bar.right - 30, Math.max(bar.left + 30, pot.left + pot.width / 2)), y: pot.top + pot.height / 2 };
    },

    destroy() {
      destroyed = true;
      for (const timer of timers) clearTimeout(timer);
      window.removeEventListener('pointerup', mouseUp);
      observer.disconnect();
    },
  };
}
