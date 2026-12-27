/** How a paint shows on swatches, rings and the walls of the room. Pure but for `setLight`. */
import { PAPER_GAP } from '../config.js';
import { deltaE, srgb8ToOklab } from '../core/color.js';

/** The paper and the palette's tray, as in tokens.css (--paper, --glass over the dark room). */
const PAPER = [255, 253, 248];
const TRAY = [17, 21, 31];
/** The lighter ground that rings are drawn on, and how clearly they must stand out from it. */
const RING_GROUND = [42, 48, 64];
const RING_CONTRAST = 3.2;
const DARK_TEXT = [20, 12, 8];

/** @param {string|number[]} color '#rrggbb', 'rgb(r, g, b)' or [r, g, b] @returns {number[]} bytes */
export function toRgb(color) {
  if (Array.isArray(color)) return color;
  if (color[0] === '#') return [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16));
  return color.match(/\d+/g).slice(0, 3).map(Number);
}

function luminance(rgb) {
  const [r, g, b] = rgb.map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** @returns {number} WCAG contrast of two colours, 1 to 21 */
export function contrast(a, b) {
  const x = luminance(toRgb(a));
  const y = luminance(toRgb(b));
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

function distance(a, b) {
  const p = [0, 0, 0];
  const q = [0, 0, 0];
  srgb8ToOklab(a[0], a[1], a[2], p);
  srgb8ToOklab(b[0], b[1], b[2], q);
  return deltaE(p[0], p[1], p[2], q[0], q[1], q[2]);
}

/**
 * The colours that go with a paint.
 * @param {string|number[]} color
 * @returns {{color: string, rgb: string, on: string, ring: string, rim: boolean}} `rgb` is "r, g, b"
 *   for rgba(); `on` the text colour that reads on it; `ring` the paint lightened until a thin line
 *   of it shows on the tray; `rim` true when a swatch needs an edge (closer than PAPER_GAP to the
 *   paper or the tray)
 */
export function paintLook(color) {
  const rgb = toRgb(color);
  let ring = rgb;
  while (contrast(ring, RING_GROUND) < RING_CONTRAST) ring = ring.map((v) => v + (255 - v) * 0.12);
  return {
    color: `rgb(${rgb.join(', ')})`,
    rgb: rgb.join(', '),
    on: contrast(rgb, [255, 255, 255]) >= contrast(rgb, DARK_TEXT) ? '#ffffff' : '#140c08',
    ring: `rgb(${ring.map(Math.round).join(', ')})`,
    rim: distance(rgb, PAPER) < PAPER_GAP || distance(rgb, TRAY) < PAPER_GAP,
  };
}

/**
 * Let a paint light the room below `el`: buttons, the wall and the tray take their glow from it.
 * @param {HTMLElement} el usually the screen's root element
 * @param {string|number[]} color
 */
export function setLight(el, color) {
  const look = paintLook(color);
  el.style.setProperty('--light', look.color);
  el.style.setProperty('--light-rgb', look.rgb);
  el.style.setProperty('--on-light', look.on);
}

/**
 * The stripes of a paint line: each colour as wide as its share. For `--mix`.
 * @param {string[]} colors
 * @param {ArrayLike<number>} weights
 * @returns {string} a CSS gradient, or 'none' when nothing is painted yet
 */
export function paintMix(colors, weights) {
  let total = 0;
  for (let i = 0; i < colors.length; i++) total += weights[i];
  if (!(total > 0)) return 'none';
  const stops = [];
  let done = 0;
  colors.forEach((color, i) => {
    if (!weights[i]) return;
    const from = (done / total) * 100;
    done += weights[i];
    stops.push(`${color} ${from.toFixed(2)}% ${((done / total) * 100).toFixed(2)}%`);
  });
  return `linear-gradient(90deg, ${stops.join(', ')})`;
}
