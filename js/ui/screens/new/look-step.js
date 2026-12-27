/** Look: the finished picture and the line art, before anything is stored (screens.md 3.5). */
import { button, setUnavailable } from '../../components.js';
import { h, setData, setStyle } from '../../dom.js';
import { icon } from '../../icons.js';
import { releaseCanvas } from '../../../intake/image.js';
import { pairOf } from './geometry.js';

const GAP_PX = 22;
/** Width of the white frame round a picture, on both sides together. */
const FRAME_PX = 18;

/**
 * @param {Object} options
 * @param {Object} options.ctx
 * @param {{id: string, name: string, estimate: string}} options.level
 * @param {import('../../../core/puzzle.js').Puzzle} options.puzzle
 * @param {HTMLCanvasElement} options.finished
 * @param {HTMLCanvasElement} options.lines
 * @param {boolean} options.canReframe false for a sample
 * @param {{onStart: () => void, onLevel: () => void, onReframe: () => void, onGallery: () => void}} options.on
 * @returns {{el: HTMLElement, heading: HTMLElement, setInstall: Function, setStarting: Function,
 *   fail: Function, layout: () => void, destroy: () => void}}
 */
export function createLookStep({ ctx, level, puzzle, finished, lines, canReframe, on }) {
  const { t } = ctx;
  const picture = (canvas, testid, key) => {
    setData(canvas, { testid });
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', t(key));
    return h('div', { class: `framed ${testid}-frame` }, canvas);
  };
  const frames = [picture(finished, 'look-finished', 'look.finishedAlt'), picture(lines, 'look-lines', 'look.linesAlt')];
  const place = h('div', { class: 'look-pictures' }, frames);
  const heading = h('h1', { tabindex: -1 }, t('look.title'));
  const facts = h('p', { class: 'look-facts num', testid: 'look-facts' }, t('look.facts', {
    level: level.name, pieces: puzzle.regionCount, colours: puzzle.colorCount, time: level.estimate,
  }));
  const install = h('p', { class: 'look-install', testid: 'look-install', hidden: true }, icon('install'), h('span', null, t('look.install')));
  const trouble = h('div', { class: 'look-trouble', role: 'alert' });
  const start = button({ text: t('look.start'), kind: 'paint', size: 'l', testid: 'look-start', onTap: on.onStart });
  // While the painting is being stored only Back still works.
  const free = (act) => () => { if (start.getAttribute('aria-disabled') !== 'true') act(); };
  const others = [
    button({ text: t('look.level'), kind: 'glass', testid: 'look-level', onTap: free(on.onLevel) }),
    canReframe && button({ text: t('look.reframe'), kind: 'glass', testid: 'look-reframe', onTap: free(on.onReframe) }),
  ].filter(Boolean);
  const el = h('section', { class: 'step step-look', testid: 'look', role: 'group', label: t('look.title'), data: { level: level.id } },
    heading, place, facts, install, trouble, h('div', { class: 'look-buttons' }, start, others));

  /** The text of the prominent button; its icon stays. */
  const say = (key) => { start.lastChild.textContent = t(key); };

  function layout() {
    const { clientWidth, clientHeight } = place;
    const aspect = finished.width / finished.height;
    // The frames are outside the pictures, so both kinds of room go off first.
    const { stacked, width, height } = pairOf(clientWidth - 2 * FRAME_PX, clientHeight - 2 * FRAME_PX, aspect, GAP_PX);
    place.classList.toggle('is-stacked', stacked);
    for (const canvas of [finished, lines]) setStyle(canvas, { width: `${Math.floor(width)}px`, height: `${Math.floor(height)}px` });
  }

  return {
    el,
    heading,
    layout,
    /** @param {boolean} shown */
    setInstall(shown) {
      install.hidden = !shown;
      if (el.isConnected) layout();
    },

    /** @param {boolean} starting */
    setStarting(starting) {
      if (starting) trouble.replaceChildren();
      for (const each of [start, ...others]) setUnavailable(each, starting);
      say(starting ? 'look.starting' : 'look.start');
      layout();
    },

    /**
     * Storing went wrong; the picture is still here and Start tries again.
     * @param {{code: string, lines: string[]}} words
     * @param {{photoToo: boolean}} more `photoToo`: closing the app would lose the photo as well
     */
    fail({ code, lines: words }, { photoToo }) {
      trouble.replaceChildren(
        h('div', { class: 'look-error', testid: 'look-error', data: { code } }, icon('warn'),
          h('div', null, words.map((line) => h('p', null, line)))),
        ...(photoToo ? [h('p', { class: 'look-error-photo', testid: 'look-error-photo' }, t('look.photoUnsaved'))] : []),
        ...(code === 'quota' ? [button({ text: t('common.toPaintings'), size: 's', testid: 'look-gallery', onTap: free(on.onGallery) })] : []),
      );
      this.setStarting(false);
    },

    /** @param {number} ms */
    fadeOut(ms) { setStyle(el, { transition: `opacity ${ms}ms ease-out`, opacity: '0' }); },

    destroy() {
      for (const canvas of [finished, lines]) releaseCanvas(canvas);
      el.remove();
    },
  };
}
