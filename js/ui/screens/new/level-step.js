/**
 * Level: five cards, each a window onto the same spot of the painter's own picture, cut into pieces at
 * the size they will have on Paint (screens.md 2.3).
 */
import { DPR_CAP, LEVELS, MAX_ZOOM } from '../../../config.js';
import { releaseCanvas } from '../../../intake/image.js';
import { createCamera } from '../../../paint/camera.js';
import { renderPicture } from '../../../paint/export.js';
import { choosePaper } from '../../../paint/renderer.js';
import { button, levelCard } from '../../components.js';
import { h, setStyle } from '../../dom.js';
import { contain, windowOn } from './geometry.js';

/** Upper share of a window that is painted; below it the paper is bare. */
const PAINTED_SHARE = 2 / 3;
/** What paint/view.js keeps free round the picture. */
const PAINT_PADDING_PX = 16;
const BLANK_ASPECT = 4 / 3;
const MIDDLE = { x: 0.5, y: 0.5 };

/**
 * The scale the whole picture has on Paint before any zooming. The two bars of that screen are measured
 * on empty copies, so their size is only ever said in components.css.
 * @param {HTMLElement} screen fills the page
 * @param {{width: number, height: number}} image
 * @returns {number} CSS px per px of `image`
 */
export function paintScale(screen, image) {
  const top = h('div', { class: 'topbar' }, h('div', { class: 'island' }));
  const bottom = h('div', { class: 'palettebar' });
  const page = h('div', { class: 'paint-bars', 'aria-hidden': true }, top, bottom);
  screen.append(page);
  const all = page.getBoundingClientRect();
  const insets = {
    top: top.getBoundingClientRect().bottom - all.top,
    bottom: all.bottom - bottom.getBoundingClientRect().top,
  };
  page.remove();
  const camera = createCamera({
    worldW: image.width, worldH: image.height, viewW: all.width, viewH: all.height, maxScale: MAX_ZOOM, padding: PAINT_PADDING_PX,
  });
  camera.setViewport(all.width, all.height, insets);
  return camera.fitScale();
}

/**
 * @param {Object} options
 * @param {Object} options.ctx
 * @param {HTMLElement} options.screen the root of the screen, for its size
 * @param {string} [options.suggested] id of the level the route names
 * @param {(levelId: string) => void} options.onLevel
 * @param {() => void} options.onChangePhoto
 * @returns {{el: HTMLElement, heading: HTMLElement, setPhoto: Function, setPicture: Function,
 *   setCurrent: Function, layout: () => void, pause: () => void, destroy: () => void}}
 */
export function createLevelStep({ ctx, screen, suggested, onLevel, onChangePhoto }) {
  const { t } = ctx;
  const heading = h('h1', { testid: 'new-title', tabindex: -1 }, t('new.title'));
  const photo = h('img', { testid: 'new-photo', alt: t('new.photoAlt'), draggable: 'false' });
  const frame = h('div', { class: 'level-photo' }, photo,
    button({ text: t('new.change'), icon: 'photo', kind: 'glass', size: 's', testid: 'new-change', onTap: onChangePhoto }));
  const place = h('div', { class: 'level-photo-place' }, frame);

  const cards = LEVELS.map((level) => {
    const card = levelCard({ level, onTap: () => onLevel(level.id) });
    card.window.dataset.testid = `new-window-${level.id}`;
    card.window.setAttribute('aria-hidden', 'true');
    if (level.id === suggested) {
      card.el.dataset.suggested = 'true';
      card.addTag(t('new.suggested'), 'new-suggested');
    }
    return { ...card, id: level.id, plain: null, canvas: null, puzzle: null, failed: false };
  });
  const list = h('div', { class: 'levels scroll' }, cards.map((card) => card.el));
  const el = h('section', { class: 'step step-level', hidden: true },
    h('div', { class: 'level-words' }, heading, h('p', { testid: 'new-lead' }, t('new.lead'))), place, list);

  let aspect = BLANK_ASPECT;
  /** What the windows show: {url, size, image, focus, key}. */
  let picture = null;
  /** The picture, spot and size of screen the windows were laid out for. */
  let laidOut = '';
  let run = null;
  /** The paper all finished windows lie on, sRGB bytes. */
  let paper = null;

  function dropPieces(card) {
    if (card.canvas) {
      card.canvas.remove();
      releaseCanvas(card.canvas);
    }
    card.canvas = null;
    card.puzzle = null;
    card.failed = false;
    delete card.window.dataset.pieces;
  }

  /** The plain photo at the right place and scale. It stays under the pieces. */
  function placePhotos() {
    const { size } = picture;
    const scale = paintScale(screen, size);
    for (const card of cards) {
      dropPieces(card);
      const { clientWidth: width, clientHeight: height } = card.window;
      const { crop, box } = windowOn({ width, height }, size, scale, picture.focus || MIDDLE);
      card.view = { crop, box };
      card.plain = card.plain || h('img', { alt: '', draggable: 'false' });
      if (card.plain.getAttribute('src') !== picture.url) card.plain.src = picture.url;
      const [kx, ky] = [box.width / crop.width, box.height / crop.height];
      setStyle(card.plain, {
        width: `${size.width * kx}px`, height: `${size.height * ky}px`,
        left: `${box.left - crop.x * kx}px`, top: `${box.top - crop.y * ky}px`,
      });
      if (!card.plain.isConnected) card.window.append(card.plain);
    }
  }

  /** One window: its upper part painted, the rest bare. */
  function draw({ view: { box } }, puzzle, onPaper, signal) {
    const filled = Uint8Array.from({ length: puzzle.regionCount }, (_, i) => (puzzle.labelY[i] < puzzle.height * PAINTED_SHARE ? 1 : 0));
    const dpr = Math.min(DPR_CAP, window.devicePixelRatio || 1);
    return renderPicture(puzzle, { filled, longSide: Math.round(Math.max(box.width, box.height) * dpr), outlines: 'all', paper: onPaper, signal });
  }

  /**
   * Show the pieces of a window. All windows lie on one paper, the darkest that any of them needs. So when
   * this one needs a darker one, the finished ones are drawn again on it, and all change together.
   */
  async function putPieces(card, puzzle, signal) {
    const all = cards.filter((each) => each.canvas || each === card);
    const piecesOf = (each) => (each === card ? puzzle : each.puzzle);
    const own = choosePaper(puzzle.palette);
    const wanted = all.length > 1 && paper[0] <= own[0] ? paper : own; // papers differ in lightness only
    const due = wanted === paper ? [card] : all;
    const canvases = [];
    try {
      for (const each of due) canvases.push(await draw(each, piecesOf(each), wanted, signal));
      signal.throwIfAborted();
    } catch (error) {
      canvases.forEach(releaseCanvas);
      throw error;
    }
    paper = wanted;
    due.forEach((each, i) => {
      const { box } = each.view;
      const pieces = piecesOf(each);
      const canvas = canvases[i];
      setStyle(canvas, { left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px`, height: `${box.height}px` });
      if (each.canvas) canvas.style.animation = 'none'; // another paper is no reason to fade in anew
      dropPieces(each);
      each.canvas = canvas;
      each.puzzle = pieces;
      each.window.append(canvas);
      each.window.dataset.pieces = 'true';
    });
  }

  /** Ask for the pieces of the windows that have none, one at a time, easiest first. */
  async function fill() {
    if (run || !picture.image) return;
    const mine = run = new AbortController();
    const { signal } = mine;
    const { image } = picture;
    for (const card of cards) {
      if (card.canvas || card.failed) continue;
      try {
        await putPieces(card, await ctx.engine.previewLevel(image, card.view.crop, card.id, { signal }), signal);
      } catch (error) {
        if (signal.aborted) return;
        card.failed = true; // not asked again before the windows are laid out anew
        console.warn(`No pieces for the window of ${card.id}`, error); // the plain photo stays
      }
    }
    if (run === mine) run = null;
  }

  function pause() {
    if (run) run.abort();
    run = null;
  }

  function layout() {
    if (el.hidden) return;
    const { clientWidth, clientHeight } = place;
    const box = contain(clientWidth, clientHeight, aspect);
    setStyle(frame, { width: `${Math.round(box.width)}px`, height: `${Math.round(box.height)}px` });
    if (!picture) return;
    const key = [picture.key, picture.size.width, picture.size.height, screen.clientWidth, screen.clientHeight].join('|');
    if (key !== laidOut) {
      pause();
      laidOut = key;
      placePhotos();
    }
    fill();
  }

  return {
    el,
    heading,
    layout,
    pause,

    /**
     * The framed photo beside the cards.
     * @param {string|null} url null for blank paper
     * @param {number} [shape] width / height
     * @returns {Promise<void>} when it can be seen
     */
    async setPhoto(url, shape) {
      if (shape) aspect = shape;
      if (url === null) photo.removeAttribute('src');
      else photo.src = url;
      photo.classList.toggle('is-blank', url === null);
      layout();
      if (url !== null) await photo.decode().catch(() => {}); // it may still load and show
    },

    /**
     * What the windows are cut from.
     * @param {{url: string, size: {width: number, height: number}, image: Object|null,
     *   focus: Object|null, key: string}} next `image` is null as long as only the plain photo can be
     *   shown, and `size` is its size. `key` names the picture and its spot: the same key keeps the
     *   windows that are done
     */
    setPicture(next) {
      picture = next;
      layout();
    },

    /** @param {string|null} levelId the level of the painting the picker was opened from */
    setCurrent(levelId) {
      for (const card of cards) {
        if (card.id !== levelId || card.el.dataset.current) continue;
        card.el.dataset.current = 'true';
        card.addTag(t('new.lastTime'), 'new-last-time');
      }
    },

    destroy() {
      pause();
      for (const card of cards) dropPieces(card);
      picture = null;
    },
  };
}
