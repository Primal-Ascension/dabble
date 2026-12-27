/**
 * Where things are on the steps of a new painting: the crop and the spot of Frame, the windows in the
 * level cards. Pure.
 *
 * Frame speaks of a "view": {turns, x, y, s}, the crop as fractions of the photo as it is turned now.
 * The window has the shape of that photo, so one number, `s`, is both its width and its height.
 */

/** Deepest crop: this many times (screens.md 2.2). */
export const DEEPEST_CROP = 4;
/** No side of the crop gets smaller than this, in pixels of the original: intake/image.js refuses less. */
export const LEAST_CROP_PX = 64;
/** Radius of the spot as shares of the window's shorter side: when it is put in, smallest, largest. */
export const SPOT_START = 0.25;
export const SPOT_MIN = 0.1;
export const SPOT_MAX = 0.5;

/** Steps of the figures that are handed out: a tenth of a pixel in a photo of 10,000. */
const STEPS = 1e5;
const round = (v) => Math.round(v * STEPS) / STEPS;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/** @typedef {{turns: 0|1|2|3, x: number, y: number, s: number}} View */
/** @typedef {import('../../../intake/image.js').Frame} Frame */
/** @typedef {import('../../../engine/focus.js').Focus} Focus */

/** The photo as it was taken. @type {Readonly<View>} */
export const WHOLE = Object.freeze({ turns: 0, x: 0, y: 0, s: 1 });

/**
 * @param {number} sourceWidth of the photo, in its own pixels
 * @param {number} sourceHeight
 * @returns {number} the smallest `s`
 */
export function smallestCrop(sourceWidth, sourceHeight) {
  // Half a pixel more, for the rounding to whole pixels in the intake.
  return Math.min(1, Math.max(1 / DEEPEST_CROP, (LEAST_CROP_PX + 0.5) / Math.min(sourceWidth, sourceHeight)));
}

/**
 * The nearest view that shows nothing beside the photo.
 * @param {View} view
 * @param {number} smallest from smallestCrop
 * @returns {View}
 */
export function legalView({ turns, x, y, s }, smallest) {
  const size = clamp(s, smallest, 1);
  return { turns, x: clamp(x, 0, 1 - size), y: clamp(y, 0, 1 - size), s: size };
}

/** The feel of a scroll view that is pulled past its end: never more than half. */
const resist = (over) => (over * 0.55) / (1 + 1.1 * over);

/**
 * What to show while a finger pulls the photo further than it goes. Rather than an empty edge the
 * photo stretches away from the edge it hangs on, and springs back when the finger lifts.
 * @param {View} raw where the fingers would have it
 * @param {View} legal from legalView
 * @returns {View}
 */
export function stretchedView(raw, legal) {
  const overX = (raw.x - legal.x) / legal.s;
  const overY = (raw.y - legal.y) / legal.s;
  // A photo pinched smaller than whole has nowhere to be, so its place counts less and less.
  const placed = Math.max(0, 1 - 5 * Math.max(0, raw.s - legal.s));
  const pulled = placed * Math.max(Math.abs(overX), Math.abs(overY));
  const deeper = raw.s < legal.s ? Math.log(legal.s / raw.s) : 0;
  const s = legal.s * (1 - 0.4 * resist(pulled) - 0.3 * resist(deeper));
  const hang = (over, at) => {
    if (pulled === 0 || Math.abs(over) < 1e-9) return at + (legal.s - s) / 2;
    return over < 0 ? at : at + legal.s - s;
  };
  return { turns: legal.turns, x: hang(overX, legal.x), y: hang(overY, legal.y), s };
}

/** @param {View} view @returns {View} after a quarter turn clockwise, with the same part of the photo in it */
export const turnView = ({ turns, x, y, s }) => ({ turns: (turns + 1) % 4, x: 1 - y - s, y: x, s });

/** @param {Focus} spot in fractions of the window @returns {Focus} after a quarter turn clockwise */
export const turnSpot = ({ x, y, r }) => ({ x: 1 - y, y: x, r });

/**
 * The spot sticks to the photo: where it lies, and how large it is, once the photo has moved.
 * Always asked with the spot and the view from the beginning of the gesture, so that pinching in and
 * back out in one go leaves the spot as it was.
 * @param {Focus} spot at the beginning, in fractions of the window
 * @param {View} before the view then
 * @param {View} now
 * @returns {Focus}
 */
export function carrySpot(spot, before, now) {
  return legalSpot({
    x: (before.x + spot.x * before.s - now.x) / now.s,
    y: (before.y + spot.y * before.s - now.y) / now.s,
    r: (spot.r * before.s) / now.s,
  });
}

/** @param {Focus} spot @returns {Focus} with its middle in the window and a size that is allowed */
export const legalSpot = ({ x, y, r }) => ({ x: clamp(x, 0, 1), y: clamp(y, 0, 1), r: clamp(r, SPOT_MIN, SPOT_MAX) });

/** @param {Focus} spot @returns {Focus} as it is handed out */
export const tidySpot = ({ x, y, r }) => ({ x: round(x), y: round(y), r: round(r) });

/** @param {View} view @returns {View} with the figures that are handed out */
export function tidyView({ turns, x, y, s }) {
  const size = round(s);
  return { turns, x: clamp(round(x), 0, round(1 - size)), y: clamp(round(y), 0, round(1 - size)), s: size };
}

/** @param {View} view @returns {boolean} whole and upright */
export const isWhole = ({ turns, x, y, s }) => turns === 0 && x === 0 && y === 0 && s === 1;

/** @param {View} view tidied @returns {Frame|null} for the intake; null for the photo as it was taken */
export const frameOf = (view) => (isWhole(view) ? null
  : { turns: view.turns, x: view.x, y: view.y, width: view.s, height: view.s });

/** @param {Frame|null} frame @returns {View} */
export const viewOf = (frame) => (frame ? { turns: frame.turns, x: frame.x, y: frame.y, s: frame.width } : { ...WHOLE });

/** @param {View} view tidied @returns {string} for `data-frame` */
export const frameText = ({ turns, x, y, s }) => [turns, x, y, s, s].join(',');

/**
 * CSS matrix that puts the upright photo, laid out at the size it has in the window before it is
 * turned, where the view wants it. For `transform-origin: 0 0`.
 * @param {View} view
 * @param {number} width of the window, CSS px
 * @param {number} height
 * @returns {string}
 */
export function photoMatrix({ turns, x, y, s }, width, height) {
  const k = 1 / s;
  // The four corners of a turn, as [a, b, c, d, e, f] with the shift in px of the turned photo.
  const [a, b, c, d, e, f] = [
    [1, 0, 0, 1, 0, 0],
    [0, 1, -1, 0, width, 0],
    [-1, 0, 0, -1, width, height],
    [0, -1, 1, 0, 0, height],
  ][turns];
  return `matrix(${[a * k, b * k, c * k, d * k, (e - x * width) * k, (f - y * height) * k].join(', ')})`;
}

/**
 * The largest box of a shape in a place.
 * @param {number} width of the place
 * @param {number} height
 * @param {number} aspect width / height
 * @returns {{width: number, height: number}}
 */
export function contain(width, height, aspect) {
  const w = Math.max(1, Math.min(width, height * aspect));
  return { width: w, height: Math.max(1, w / aspect) };
}

/**
 * Two pictures of one shape in a place, side by side or one above the other, whichever makes them larger.
 * @param {number} width
 * @param {number} height
 * @param {number} aspect
 * @param {number} gap
 * @returns {{stacked: boolean, width: number, height: number}} the size of one picture
 */
export function pairOf(width, height, aspect, gap) {
  const beside = contain((width - gap) / 2, height, aspect);
  const above = contain(width, (height - gap) / 2, aspect);
  const stacked = above.width > beside.width;
  return { stacked, ...(stacked ? above : beside) };
}

/** Along one side: which pixels of the picture a window shows, and where they lie in it. */
function along(window, picture, scale, centre) {
  const wanted = window / scale;
  if (wanted >= picture) {
    // The picture ends inside the window: it stands in the middle, on blank paper.
    return { at: 0, size: picture, from: (window - picture * scale) / 2, length: picture * scale };
  }
  const size = Math.max(1, Math.round(wanted));
  const at = clamp(Math.round(centre * picture - wanted / 2), 0, picture - size);
  // Rounded to whole pixels the crop is off by a hair, so it is drawn to fill the window exactly.
  return { at, size, from: 0, length: window };
}

/**
 * The part of the picture that shows in a level card's window (screens.md 2.3).
 * @param {{width: number, height: number}} window CSS px
 * @param {{width: number, height: number}} picture px of the image
 * @param {number} scale CSS px per px of the image
 * @param {{x: number, y: number}} centre fractions of the picture
 * @returns {{crop: {x: number, y: number, width: number, height: number},
 *   box: {left: number, top: number, width: number, height: number}}} `crop` in whole pixels of the
 *   image, `box` its place in the window in CSS px
 */
export function windowOn(window, picture, scale, centre) {
  const h = along(window.width, picture.width, scale, centre.x);
  const v = along(window.height, picture.height, scale, centre.y);
  return {
    crop: { x: h.at, y: v.at, width: h.size, height: v.size },
    box: { left: h.from, top: v.from, width: h.length, height: v.length },
  };
}
