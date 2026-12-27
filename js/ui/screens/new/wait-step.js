/**
 * Generating: a brush crosses the photo as the work advances and leaves a pencil drawing behind it
 * (screens.md 3.1 to 3.4). The wipe is the progress bar.
 */
import { button, errorPanel } from '../../components.js';
import { h, setData, setStyle } from '../../dom.js';
import { contain } from './geometry.js';
import { createStageLine, shareOf } from './stages.js';

/** The bristles: how far each runs ahead of the others, in px, from the top to the bottom. */
const BRISTLES = [4, 10, 2, 13, 8, 17, 9, 21, 12, 24, 15, 20, 10, 18, 6, 14, 3, 11, 16, 22, 13, 19, 8, 12, 1, 9, 5];
/** Width of the brush, and how much of it may be ragged on either side. */
const BRUSH_PX = 104;
const RAGGED_PX = 26;
/** Where the left side of the brush is: just out of sight at 0 and at 100%. */
const AT = `calc(var(--at) * (100% + ${BRUSH_PX}px) - ${BRUSH_PX}px)`;

const row = (i) => `${((i / (BRISTLES.length - 1)) * 100).toFixed(1)}%`;
const front = BRISTLES.map((ahead, i) => `calc(100% - ${RAGGED_PX - ahead}px) ${row(i)}`);
const tail = BRISTLES.map((ahead, i) => `${RAGGED_PX - BRISTLES[(i * 7 + 3) % BRISTLES.length]}px ${row(i)}`);
const BRUSH_CLIP = `polygon(${tail.join(', ')}, ${front.reverse().join(', ')})`;
/** The drawing ends under the middle of the brush. */
const PENCIL_CLIP = `inset(0 calc(100% - ${BRUSH_PX / 2}px - ${AT}) 0 0)`;

/**
 * @param {Object} options
 * @param {Object} options.ctx
 * @param {{id: string, name: string}} options.level
 * @param {string|null} options.url the framed photo, or null while it is not there yet
 * @param {number} options.aspect its shape
 * @param {() => void} options.onCancel
 * @param {() => void} options.onRetry
 * @returns {{el: HTMLElement, heading: HTMLElement, setPhoto: Function, progress: Function,
 *   restart: Function, fail: Function, layout: () => void, destroy: () => void}}
 */
export function createWaitStep({ ctx, level, url, aspect, onCancel, onRetry }) {
  const { t, format } = ctx;
  const pictures = [h('img', { alt: '', draggable: 'false' }), h('img', { alt: '', draggable: 'false', class: 'gen-pencil' })];
  pictures[1].style.clipPath = PENCIL_CLIP;
  const brush = h('span', { class: 'gen-brush' });
  setStyle(brush, { clipPath: BRUSH_CLIP, left: AT, width: `${BRUSH_PX}px` });
  const photo = h('div', { class: 'gen-photo', testid: 'gen-photo', 'aria-hidden': true }, pictures, brush);
  const place = h('div', { class: 'gen-place' }, photo);
  const name = h('b', { class: 'gen-level', testid: 'gen-level', tabindex: -1 }, level.name);
  const line = h('p', { class: 'gen-stage', testid: 'gen-stage', 'aria-live': 'polite' });
  const slow = h('p', { class: 'gen-slow', testid: 'gen-slow', hidden: true }, t('gen.slow'));
  const bar = h('div', {
    class: 'gen-progress num', testid: 'gen-progress', role: 'progressbar', label: t('gen.title'),
    'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': 0,
  }, format.percent(0, 100));
  const work = h('div', { class: 'gen-work' }, place,
    h('div', { class: 'gen-words' }, name, bar, h('div', { class: 'gen-lines' }, line, slow)),
    button({ text: t('common.cancel'), testid: 'gen-cancel', kind: 'glass', onTap: onCancel }));
  const el = h('section', { class: 'step step-gen', testid: 'generating', role: 'group', label: t('gen.title') }, work);
  let panel = null;
  let reached = 0;

  const stages = createStageLine({
    show(stage) {
      line.dataset.stage = stage;
      line.textContent = t(`gen.stage.${stage}`);
    },
    slow(on) { slow.hidden = !on; },
  });

  function reach(share) {
    reached = share;
    photo.style.setProperty('--at', share.toFixed(4));
    const percent = Math.floor(share * 100 + 1e-6);
    bar.setAttribute('aria-valuenow', String(percent));
    bar.textContent = format.percent(percent, 100);
  }

  function layout() {
    const box = contain(place.clientWidth, place.clientHeight, aspect);
    setStyle(photo, { width: `${Math.round(box.width)}px`, height: `${Math.round(box.height)}px` });
  }

  const step = {
    el,
    heading: name,
    layout,

    /** @param {string|null} next @param {number} shape width / height */
    setPhoto(next, shape) {
      aspect = shape;
      for (const picture of pictures) {
        picture.hidden = next === null;
        if (next !== null && picture.getAttribute('src') !== next) picture.src = next;
      }
      if (el.isConnected) layout();
    },

    /** @param {string} stage @param {number} fraction as in shareOf */
    progress(stage, fraction) {
      stages.set(stage);
      reach(Math.max(reached, shareOf(stage, fraction)));
    },

    /** Begin at a stage: the first time, and after Try again. @param {string} stage */
    restart(stage) {
      if (panel) panel.remove();
      panel = null;
      work.hidden = false;
      stages.restart(stage);
      reach(shareOf(stage, 0));
      layout();
    },

    /** @param {{code: string, lines: string[]}} words */
    fail({ code, lines }) {
      stages.stop();
      work.hidden = true;
      if (panel) panel.remove();
      panel = errorPanel({
        title: t('gen.error.title'), body: lines[0], testid: 'gen-error', code,
        actions: [
          button({ text: t('common.retry'), icon: 'retry', kind: 'paint', testid: 'gen-retry', onTap: onRetry }),
          button({ text: t('gen.otherLevel'), testid: 'gen-other-level', onTap: onCancel }),
        ],
      });
      if (lines[1]) panel.querySelector('p').after(h('p', null, lines[1]));
      el.append(panel);
    },

    destroy() {
      stages.stop();
      for (const picture of pictures) picture.removeAttribute('src');
      el.remove();
    },
  };
  setData(el, { level: level.id });
  step.setPhoto(url, aspect);
  return step;
}
