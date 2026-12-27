/** The bubble by the finger that says which number a piece has (screens.md 4.4). No red, no scolding. */
import { h, setStyle } from '../../dom.js';

const SHOW_MS = 900;
/** Above the finger, which would cover it. */
const LIFT_PX = 34;
const EDGE_PX = 16;

/** @param {{ctx: Object, colors: string[]}} options `colors` by palette index */
export function createWrongBubble({ ctx, colors }) {
  // Said through a region of its own, which has to be there before its words are.
  const said = h('div', { class: 'sr', role: 'status', 'aria-live': 'polite' });
  const el = h('div', { class: 'paint-wrong-place' }, said);
  let bubble = null;
  let timer = 0;

  function clear() {
    clearTimeout(timer);
    if (bubble) bubble.remove();
    bubble = null;
  }

  return {
    el,

    /** @param {{color: number, x: number, y: number}} tap in px from the corner of the canvas @param {number} top end of the top bar */
    show({ color, x, y }, top) {
      clear();
      const text = ctx.t('paint.wrong', { n: color + 1 });
      bubble = h('div', { class: 'paint-wrong', testid: 'paint-wrong', 'aria-hidden': true },
        h('i', { style: { background: colors[color] } }), text);
      el.append(bubble);
      const half = bubble.offsetWidth / 2;
      const under = y - LIFT_PX - bubble.offsetHeight < top;
      setStyle(bubble, {
        left: `${Math.round(Math.min(el.clientWidth - EDGE_PX - half, Math.max(EDGE_PX + half, x)) - half)}px`,
        top: `${Math.round(under ? y + LIFT_PX : y - LIFT_PX - bubble.offsetHeight)}px`,
      });
      said.textContent = text;
      timer = setTimeout(() => { clear(); said.textContent = ''; }, SHOW_MS);
    },

    clear,
  };
}
