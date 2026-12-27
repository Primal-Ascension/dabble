/**
 * The arrows at the edges that lead to the last pieces of a colour (screens.md 4.7), and the choice of
 * the colour that is offered in place of one with nothing in view (4.3).
 */
import { h } from '../../dom.js';
import { icon } from '../../icons.js';
import { format } from '../../strings.js';

const SIDES = ['left', 'right', 'top', 'bottom'];

/**
 * Which edges hide pieces, and which piece is nearest behind each. A piece off a corner counts for the
 * edge it is furthest beyond.
 * @param {number[]} ids pieces to find
 * @param {ArrayLike<number>} xs where their numbers are, by id
 * @param {ArrayLike<number>} ys
 * @param {{x0: number, y0: number, x1: number, y1: number}} open what can be seen, in the same units
 * @returns {{side: string, count: number, id: number, distance: number, nearest: boolean}[]} at most four;
 *   `nearest` marks the one that leads to the nearest piece of all
 */
export function edgesWithPieces(ids, xs, ys, { x0, y0, x1, y1 }) {
  const found = new Map();
  for (const id of ids) {
    const x = xs[id];
    const y = ys[id];
    if (x >= x0 && x < x1 && y >= y0 && y < y1) continue;
    const beyond = [x0 - x, x - x1, y0 - y, y - y1];
    const side = SIDES[beyond.indexOf(Math.max(...beyond))];
    const distance = Math.hypot(Math.max(beyond[0], beyond[1], 0), Math.max(beyond[2], beyond[3], 0));
    const known = found.get(side);
    if (!known) found.set(side, { side, count: 1, id, distance, nearest: false });
    else {
      known.count++;
      if (distance < known.distance) Object.assign(known, { id, distance });
    }
  }
  const edges = SIDES.filter((side) => found.has(side)).map((side) => found.get(side));
  let best = null;
  for (const edge of edges) if (!best || edge.distance < best.distance) best = edge;
  if (best) best.nearest = true;
  return edges;
}

/**
 * @param {ArrayLike<number>} inView unpainted pieces in view, by colour
 * @param {number} selected
 * @returns {number} the colour to offer, or -1 when the selected one has work here, or none has
 */
export function colorToOffer(inView, selected) {
  if (selected < 0 || inView[selected] > 0) return -1;
  let best = -1;
  for (let k = 0; k < inView.length; k++) if (inView[k] > 0 && (best < 0 || inView[k] > inView[best])) best = k;
  return best;
}

/**
 * @param {{ctx: Object, onFind: (id: number) => void}} options
 * @returns {{el: HTMLElement, show: (edges: Object[]) => void}} `show([])` takes them all away
 */
export function createFinder({ ctx, onFind }) {
  const arrows = {};
  for (const side of SIDES) {
    const count = h('span', { class: 'num' });
    const arrow = h('button', {
      type: 'button', class: `finder finder-${side} glass`, testid: `finder-${side}`, hidden: true, data: { sound: 'zoom' },
      onclick: () => onFind(arrows[side].id),
    }, icon('back'), count);
    arrows[side] = { el: arrow, count, id: -1 };
  }
  return {
    el: h('div', { class: 'finders' }, SIDES.map((side) => arrows[side].el)),
    show(edges) {
      for (const side of SIDES) {
        const edge = edges.find((one) => one.side === side);
        const arrow = arrows[side];
        arrow.el.hidden = !edge;
        if (!edge) continue;
        arrow.id = edge.id;
        arrow.count.textContent = format.count(edge.count);
        arrow.el.classList.toggle('is-nearest', edge.nearest);
        arrow.el.setAttribute('aria-label', ctx.t('finder.aria', { left: edge.count }));
      }
    },
  };
}
