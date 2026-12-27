/**
 * What stands in the picture's place until the painting is there: blank paper, and after a moment the
 * painting's own thumbnail, blurred (screens.md 4.9).
 */
import { h, setStyle } from '../../dom.js';

const PICTURE_AFTER_MS = 300;
/** As paint/view.js keeps round the picture. */
const PADDING_PX = 16;
const LEAVE_MS = 200;
const FIRST_RATIO = 4 / 3;

/**
 * @param {number} width of the open area, CSS px
 * @param {number} height
 * @param {number} ratio of the picture, width / height
 * @returns {{width: number, height: number}} as large as the whole picture shows
 */
export function paperSize(width, height, ratio) {
  const w = Math.max(1, width - 2 * PADDING_PX);
  const k = Math.min(w, Math.max(1, height - 2 * PADDING_PX) * ratio);
  return { width: k, height: k / ratio };
}

/** @param {() => {top: number, bottom: number}} insets what the bars cover, in CSS px */
export function createWaiting(insets) {
  const picture = h('div', { class: 'paint-wait-picture', hidden: true });
  const paper = h('div', { class: 'paint-wait-paper' }, picture);
  const el = h('div', { class: 'paint-wait', 'aria-hidden': true }, paper);
  let url = null;
  let ratio = FIRST_RATIO;

  function place() {
    const { top, bottom } = insets();
    setStyle(el, { top: `${top}px`, bottom: `${bottom}px` });
    const { width, height } = paperSize(el.clientWidth, el.clientHeight, ratio);
    setStyle(paper, { width: `${width}px`, height: `${height}px` });
  }

  const timer = setTimeout(() => { picture.hidden = false; }, PICTURE_AFTER_MS);

  function forget() {
    clearTimeout(timer);
    if (url) URL.revokeObjectURL(url);
    url = null;
    el.remove();
  }

  return {
    el,
    place,
    /** @param {{width: number, height: number, thumb: Blob|null}} meta */
    show(meta) {
      if (meta.width > 0 && meta.height > 0) ratio = meta.width / meta.height;
      if (meta.thumb && !url) {
        url = URL.createObjectURL(meta.thumb);
        picture.style.backgroundImage = `url("${url}")`;
      }
      place();
    },
    /** Gone at once, or in a moment over the picture that is there by now. */
    leave({ softly = false } = {}) {
      if (!softly) { forget(); return; }
      el.classList.add('is-leaving');
      setTimeout(forget, LEAVE_MS);
    },
  };
}
