/**
 * The shelf over the palette (screens.md 4.1): one line for one thing at a time. A tip for people who
 * paint for the first time (4.9), else the offer of a colour that has work here (4.3).
 */
import { tip } from '../../components.js';
import { h, setData, setStyle } from '../../dom.js';
import { paintLook } from '../../paint-look.js';

export const TIPS = ['swipe', 'move', 'hold'];
/** Pause between two tips. */
const TIP_PAUSE_MS = 2000;
/** Whoever paints this many pieces under a tip needs no lesson. */
const TIP_PIECES = 10;

/** @param {any} seen the setting `tips` @returns {number} index of the next tip; 3 when all are gone */
export function nextTip(seen) {
  return Number.isInteger(seen) && seen > 0 ? Math.min(seen, TIPS.length) : 0;
}

/**
 * Does a box lie on a circle?
 * @param {HTMLElement} box
 * @param {{x: number, y: number, r: number}} circle CSS px in the window
 * @param {{fresh?: boolean}} [more] `fresh`: the box was added just now, so its place is asked for without its animation
 */
export function liesOn(box, { x, y, r }, { fresh = false } = {}) {
  if (fresh) box.style.animation = 'none';
  const { left, right, top, bottom } = box.getBoundingClientRect();
  if (fresh) box.style.animation = '';
  return x + r > left && x - r < right && y + r > top && y - r < bottom;
}

/**
 * @param {Object} options
 * @param {Object} options.ctx
 * @param {string[]} options.colors by palette index
 * @param {(k: number) => void} options.onOffer
 * @param {() => ({x: number, y: number, r: number}|null)} options.keepClear what no new tip may cover
 */
export function createShelf({ ctx, colors, onOffer, keepClear }) {
  const { t, settings } = ctx;
  const el = h('div', { class: 'paint-shelf' });
  let tipName = null; // the tip that shows
  let painted = 0; // since it appeared
  let timer = 0;
  let offered = -1;
  let selected = -1;
  let closed = false;

  const pot = h('span', { class: 'offer-pot wet num' });
  const words = h('span');
  const offer = h('button', {
    type: 'button', class: 'offer glass', testid: 'paint-offer', data: { sound: 'none' }, onclick: () => onOffer(offered),
  }, pot, words);

  function render() {
    if (tipName) return;
    if (offered < 0 || closed) {
      offer.remove();
      return;
    }
    const look = paintLook(colors[offered]);
    pot.textContent = String(offered + 1);
    setStyle(pot, { '--c': look.color, '--on': look.on });
    pot.classList.toggle('has-rim', look.rim);
    words.textContent = t('paint.offer', { n: selected + 1, k: offered + 1 });
    setData(offer, { color: offered + 1 });
    if (!offer.isConnected) el.append(offer);
  }

  function showTip() {
    const next = TIPS[nextTip(settings.get('tips', 0))];
    if (!next || closed) return;
    tipName = next;
    painted = 0;
    const box = tip({ text: t(`tip.${next}`), testid: 'paint-tip', onTap: () => done(next) });
    box.dataset.tip = next;
    el.replaceChildren(box);
    const circle = keepClear();
    if (!circle || !liesOn(box, circle, { fresh: true })) return;
    // The painter was just shown a piece that lies here: the tip waits.
    tipName = null;
    el.replaceChildren();
    render();
    timer = setTimeout(showTip, TIP_PAUSE_MS);
  }

  /** This tip has done its job, if it is the one that shows. */
  function done(name) {
    if (tipName !== name || closed) return;
    tipName = null;
    settings.set('tips', TIPS.indexOf(name) + 1);
    el.replaceChildren();
    render();
    timer = setTimeout(showTip, TIP_PAUSE_MS);
  }

  showTip();

  return {
    el,
    done,

    /**
     * The painter was led to a piece. If it lies under the tip, the tip goes.
     * @param {{x: number, y: number, r: number}} circle round it, CSS px in the window
     */
    uncover(circle) {
      if (tipName && liesOn(el.firstElementChild, circle)) done(tipName);
    },

    /** A piece was painted. */
    painted() {
      if (tipName && ++painted >= TIP_PIECES) done(tipName);
    },

    /** @param {number} k the colour to offer, or -1 @param {number} now the selected colour */
    offer(k, now) {
      if (k === offered && now === selected) return;
      offered = k;
      selected = now;
      render();
    },

    /** Nothing more to say on this painting. */
    close() {
      closed = true;
      tipName = null;
      clearTimeout(timer);
      el.replaceChildren();
    },
  };
}
