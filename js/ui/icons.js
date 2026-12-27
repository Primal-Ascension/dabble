/**
 * The app's own drawings: icons on a 24 px grid with round 2 px strokes, the wordmark, and the
 * unpainted picture of the empty gallery. All of it is inline SVG, so nothing has to be loaded.
 */
import { APP_NAME } from '../config.js';
import { fromMarkup, h } from './dom.js';

const PATHS = {
  back: '<path d="M15 5l-7 7 7 7"/>',
  arrow: '<path d="M5 12h14M13 6l6 6-6 6"/>',
  close: '<path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/>',
  check: '<path d="M5 12.8l4.6 4.5L19 7.5"/>',
  more: '<g class="solid"><circle cx="5.5" cy="12" r="1.9"/><circle cx="12" cy="12" r="1.9"/><circle cx="18.5" cy="12" r="1.9"/></g>',
  camera: '<path d="M4 8.5A2.5 2.5 0 0 1 6.5 6h1.2l1-1.6A1.8 1.8 0 0 1 10.2 3.5h3.6a1.8 1.8 0 0 1 1.5.9L16.3 6h1.2A2.5 2.5 0 0 1 20 8.5v8a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 16.5z"/><circle cx="12" cy="12.5" r="3.5"/>',
  photo: '<rect x="3.5" y="4.5" width="17" height="15" rx="3.5"/><circle cx="8.6" cy="9.5" r="1.7" class="solid"/><path d="M4 17l4.6-4.2a1.5 1.5 0 0 1 2 0L13 15l2.2-2.1a1.5 1.5 0 0 1 2.1 0L20.5 16"/>',
  settings: '<path d="M4 7h9M19 7h1M4 17h1M11 17h9"/><circle cx="16" cy="7" r="2.7"/><circle cx="8" cy="17" r="2.7"/>',
  hint: '<path d="M9 17.5h6M10.3 21h3.4"/><path d="M8.7 14.6A6.3 6.3 0 1 1 15.3 14.6c-.5.5-.7 1-.7 1.6v1.3H9.4v-1.3c0-.6-.2-1.1-.7-1.6z"/>',
  fit: '<path d="M4 9V6.5A2.5 2.5 0 0 1 6.5 4H9M15 4h2.5A2.5 2.5 0 0 1 20 6.5V9M20 15v2.5a2.5 2.5 0 0 1-2.5 2.5H15M9 20H6.5A2.5 2.5 0 0 1 4 17.5V15"/>',
  peek: '<path d="M2.8 12S6 5.5 12 5.5 21.2 12 21.2 12 18 18.5 12 18.5 2.8 12 2.8 12z"/><circle cx="12" cy="12" r="2.8"/>',
  sound: '<path d="M4 9.7v4.6h3l4.5 3.7V6L7 9.7z"/><path d="M15 9.2a4 4 0 0 1 0 5.6M17.8 6.5a7.8 7.8 0 0 1 0 11"/>',
  mute: '<path d="M4 9.7v4.6h3l4.5 3.7V6L7 9.7z"/><path d="M15.5 9.7l5 5M20.5 9.7l-5 5"/>',
  play: '<path d="M8 5.6v12.8a1 1 0 0 0 1.5.9l10-6.4a1 1 0 0 0 0-1.7l-10-6.5A1 1 0 0 0 8 5.6z" class="solid"/>',
  skip: '<path d="M6 6.2v11.6a1 1 0 0 0 1.5.8l8.5-5.8a1 1 0 0 0 0-1.6L7.5 5.4A1 1 0 0 0 6 6.2z" class="solid"/><path d="M19 6v12"/>',
  save: '<path d="M12 4v10.5M7.5 10.5L12 15l4.5-4.5M4.5 16v1.5A2.5 2.5 0 0 0 7 20h10a2.5 2.5 0 0 0 2.5-2.5V16"/>',
  share: '<path d="M12 15V3.8M8 7.3l4-3.8 4 3.8M8 10.5H6.8a2.3 2.3 0 0 0-2.3 2.3v5.4a2.3 2.3 0 0 0 2.3 2.3h10.4a2.3 2.3 0 0 0 2.3-2.3v-5.4a2.3 2.3 0 0 0-2.3-2.3H16"/>',
  compare: '<rect x="3.5" y="5" width="17" height="14" rx="3"/><path d="M12 2.5v19"/><path d="M12 5h5.5a3 3 0 0 1 3 3v8a3 3 0 0 1-3 3H12z" class="solid"/>',
  grid: '<rect x="4" y="4" width="6.5" height="6.5" rx="1.8"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.8"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.8"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.8"/>',
  trash: '<path d="M5 7h14M10 7V4.5h4V7M7 7l.8 12h8.4L17 7"/>',
  rename: '<path d="M5 19l.9-3.9L15.7 5.3a2 2 0 0 1 2.9 2.9L8.9 18.1zM13.8 7.2l2.9 2.9"/>',
  retry: '<path d="M19.5 12a7.5 7.5 0 1 1-2.4-5.5M17.8 3.2v3.8H14"/>',
  warn: '<path d="M12 4.2l8.3 14.3a1 1 0 0 1-.9 1.5H4.6a1 1 0 0 1-.9-1.5zM12 10v4"/><circle cx="12" cy="17" r="1.2" class="solid"/>',
  info: '<circle cx="12" cy="12" r="8.5"/><path d="M12 11.3v5"/><circle cx="12" cy="7.9" r="1.2" class="solid"/>',
  install: '<rect x="4" y="4" width="16" height="16" rx="4.5"/><path d="M12 8.3v7.4M8.3 12h7.4"/>',
  lock: '<rect x="5" y="10.5" width="14" height="9.5" rx="2.8"/><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5"/>',
  turn: '<rect x="4" y="10" width="11" height="10" rx="2.5"/><path d="M12 4.5h3a5 5 0 0 1 5 5v2M9.5 4.5l3-2.3v4.6z"/>',
  focus: '<circle cx="12" cy="12" r="6.5"/><circle cx="12" cy="12" r="2" class="solid"/><path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3"/>',
  touch: '<path d="M9 12.5V5.7a1.8 1.8 0 0 1 3.6 0v5l4.3.9a2.6 2.6 0 0 1 2 3l-.7 3.6a3.3 3.3 0 0 1-3.2 2.6h-2.6a3.9 3.9 0 0 1-3-1.4L5.5 15a1.7 1.7 0 0 1 2.5-2.2z"/>',
};

/** Names that `icon` knows. */
export const ICON_NAMES = Object.freeze(Object.keys(PATHS));

/**
 * An icon in the colour of the text around it. It is hidden from VoiceOver: name the button.
 * @param {string} name one of ICON_NAMES
 * @returns {SVGElement}
 */
export function icon(name) {
  if (!PATHS[name]) throw new Error(`No icon "${name}"`);
  return fromMarkup(`<svg class="icon" viewBox="0 0 24 24" aria-hidden="true">${PATHS[name]}</svg>`);
}

/** The letters of "dabble": stem or bar, and the bowl with the paint it holds. */
const LETTERS = [
  [17, '--easy', 'M29 6V45'],
  [50, '--medium', 'M62 21V45'],
  [83, '--hard', 'M71 6V45'],
  [116, '--ultra', 'M104 6V45'],
  [null, null, 'M137 6V45'],
  [158, '--insane', 'M146 33H170'],
];

/**
 * The wordmark: five bowls in the word, one filled with each level's paint. Every letter is a
 * `<g data-letter="0..5">` of its own. Under another name than Dabble it is plain heavy type.
 * @returns {Element}
 */
export function logo() {
  if (APP_NAME !== 'Dabble') return h('span', { class: 'logo-text' }, APP_NAME);
  const letters = LETTERS.map(([x, paint, stem], i) => {
    const bowl = paint
      ? `<circle cx="${x}" cy="33" r="12" style="fill:var(${paint})"/><ellipse cx="${x - 2}" cy="28" rx="3.4" ry="1.7" fill="#fff" stroke="none" opacity=".8"/>`
      : '';
    return `<g data-letter="${i}">${bowl}<path d="${stem}"/></g>`;
  });
  return fromMarkup('<svg class="logo" viewBox="0 0 175 50" role="img"><g style="stroke:var(--ink)" stroke-width="5" '
    + `stroke-linecap="round" stroke-linejoin="round" fill="none">${letters.join('')}</g></svg>`);
}

/** @returns {SVGElement} a small sheet of paper with numbered outlines and no paint yet */
export function emptyArt() {
  const numbers = [[20, 30, 3], [68, 32, 1], [114, 30, 7], [25, 78, 5], [73, 76, 2], [112, 78, 4]]
    .map(([x, y, n]) => `<text x="${x}" y="${y}">${n}</text>`).join('');
  return fromMarkup('<svg viewBox="0 0 132 92" aria-hidden="true">'
    + '<rect x="2" y="2" width="128" height="88" rx="4" style="fill:var(--paper)"/>'
    + '<path fill="none" style="stroke:var(--paper-line)" stroke-width="1.5" d="M2 60Q30 38 52 56T96 50T130 58M40 2Q50 30 34 47M52 56Q60 74 48 90M96 50Q84 26 98 2M96 50Q104 70 92 90"/>'
    + `<g style="fill:var(--paper-num);font-family:var(--font)" font-size="12" font-weight="600" text-anchor="middle">${numbers}</g></svg>`);
}

/** @returns {SVGElement} the paint that runs off the window of the Insane card */
export function drip() {
  return fromMarkup('<svg class="level-drip" viewBox="0 0 200 78" preserveAspectRatio="none" aria-hidden="true">'
    + '<defs><linearGradient id="molten-drip" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ff4a1a"/><stop offset=".45" stop-color="#ff7a1f"/><stop offset="1" stop-color="#ffc53d"/></linearGradient></defs>'
    + '<path fill="url(#molten-drip)" d="M0 0H200V8C200 20 193 22 191 30C189 40 192 52 185 52C178 52 181 38 178 28C176 20 169 20 167 28C164 42 169 74 159 74C149 74 154 44 150 28C148 17 138 13 128 12C117 11 106 15 96 13C80 9 62 15 46 11C30 8 14 14 0 9Z"/>'
    + '<path d="M157 40Q154.5 56 157 66M184 32V45" stroke="#fff" stroke-opacity=".7" stroke-width="2.5" stroke-linecap="round" fill="none"/></svg>');
}
