/**
 * App-wide constants and the five difficulty levels.
 * Everything that needs a level's numbers reads them from here.
 */

/** Working title. The only other place it may appear is the web manifest. */
export const APP_NAME = 'Dabble';

export const APP_VERSION = '0.1.0';

/** Deepest zoom, in CSS pixels per working-image pixel. */
export const MAX_ZOOM = 12;

/** Canvases never use a higher device pixel ratio than this (iPad canvas memory). */
export const DPR_CAP = 2;

/** Working-image side limits: 4096 is the iPad canvas limit. */
const MIN_SIDE = 64;
const MAX_SIDE = 4096;

/*
 * The constants of SPEC section 4.1.
 * _PX is CSS px on screen, _WORLD is working-image px, _MS is milliseconds.
 * "(start)" marks a starting value that its owner may tune, here only. The rest are fixed.
 */

// Touch and the tap rule (SPEC 7.2).

/** Tap rule: the snap radius on screen, at most. */
export const SNAP_MAX_PX = 22;
/** Tap rule: the snap radius in the picture, at most. */
export const SNAP_MAX_WORLD = 6;
/** Tap rule: a piece of the wrong colour with at least this radius on screen is a clear hit. */
export const CLEAR_HIT_PX = 11;
/** Half the width of a painting swipe. */
export const STROKE_RADIUS_PX = 14;
/** A finger that moved less than this is still; a stroke gets its width beyond it. */
export const TAP_SLOP_PX = 10;
export const LONG_PRESS_MS = 450;
/** The second tap of a double tap comes within this time; also the quick-tapping rule. */
export const DOUBLE_TAP_MS = 300;
/** The second tap of a double tap lands within this distance; also the quick-tapping rule. */
export const DOUBLE_TAP_PX = 30;
/** After the game has chosen a colour itself, a miss does not count for this long. */
export const AUTO_SELECT_GRACE_MS = 500;
/** How many times closer a double tap zooms. */
export const DOUBLE_TAP_ZOOM = 2.5;
/** From this share of the deepest zoom, a double tap fits the whole picture. */
export const DOUBLE_TAP_FIT_SHARE = 0.8;

// Numbers in the pieces: heights of the digits (SPEC 7.2).

/** Numbers show from this height. */
export const NUMBER_MIN_PX = 9;
/** Numbers of the selected colour are drawn at least this high. */
export const NUMBER_SELECTED_MIN_PX = 11;
/** A double tap lands where the number is at least this high. */
export const NUMBER_LANDING_PX = 14;
/** Digit height as a multiple of the piece's labelR (start). */
export const NUMBER_FILL = 1.0;
/** Numbers are never drawn higher than this (start). */
export const NUMBER_MAX_PX = 28;

// Hint, highlight and finding pieces (SPEC 7.2 and 8.7).

/** A hint zooms in until the piece has this radius on screen. */
export const HINT_RADIUS_PX = 24;
/** How long the ring round a hinted piece stays. */
export const HINT_RING_MS = 6000;
/** A selected piece at least this wide has a pattern; a smaller one a plain highlight tone. */
export const PATTERN_MIN_PX = 14;
/** OKLab distance of the highlight tone from both the paper and the paint. */
export const HIGHLIGHT_GAP = 0.15;
/** Beacons show when this many pieces of the selected colour are left, or fewer. */
export const BEACON_MAX_LEFT = 25;
/** Width of a beacon. */
export const BEACON_PX = 14;
/** Edge arrows show when this many pieces of the selected colour are left, or fewer. */
export const FINDER_MAX_LEFT = 10;

// Paper and outlines (SPEC 7.2).

/** OKLab distance the paper keeps from every palette colour. */
export const PAPER_GAP = 0.12;
/** How far the paper may be darkened for that, in OKLab lightness (start). */
export const PAPER_SHIFT_MAX = 0.20;
/** Thinnest and widest outline (start). */
export const LINE_MIN_PX = 0.35;
export const LINE_MAX_PX = 1.25;
/** Faintest and strongest outline, as an opacity (start). */
export const LINE_MIN_ALPHA = 0.35;
export const LINE_MAX_ALPHA = 0.90;
/** Mean piece size on screen at which the least and the most of both apply (start). */
export const LINE_THIN_AT_PX = 6;
export const LINE_FULL_AT_PX = 40;
/**
 * Stroke in a painted piece's own colour that closes the seam; in device px, not CSS px. The corner of a pixel
 * that a slanted edge crosses lies up to 0.71 px from the edge, so 1 px is not enough: measured, it lets up to
 * 11 % of the paper through, 2 px up to 0.9 % (WebKit), 2.25 px at most 0.42 %, one step of 255.
 */
export const SEAM_STROKE_DEVICE_PX = 2.25;

// Bitmaps, index and redraw (SPEC 7.2).

/** Most pixels in the whole-picture bitmap. */
export const OVERVIEW_MAX_PIXELS = 4000000;
/** The crisp bitmap goes this far past the viewport on every side (start). */
export const CRISP_MARGIN_PX = 128;
/** Side of a tile of the puzzle index (start). */
export const INDEX_TILE_WORLD = 64;
/** Limit for the first useful redraw pass; for tests and the probe page. */
export const REDRAW_FIRST_MS = 120;
/** Limit for the full redraw pass; for tests and the probe page. */
export const REDRAW_FULL_MS = 600;

// Replay, sharing and the photo (SPEC 8.3 and 8.5).

/** Length of the replay, by level id. */
export const REPLAY_MS = Object.freeze({
  easy: 8000, medium: 12000, hard: 18000, ultra: 24000, insane: 30000,
});
/** Longer side of the picture that is shared, in pixels. */
export const SHARE_LONG_SIDE = 3072;
/** The framed photo is kept at the size of this level, whatever level is painted. */
export const PHOTO_LEVEL = 'insane';
/** A camera picture with no sRGB byte above this is black (start). */
export const CAMERA_BLACK_MAX = 8;

// Saving (SPEC 8.1 and 8.2).

/** Longest wait after the first unsaved fill. */
export const SAVE_MAX_WAIT_MS = 1000;
/** Limit of one database transaction. */
export const STORE_TRANSACTION_MS = 10000;
/** The saver tries a failed save again after this. */
export const SAVE_RETRY_MS = 30000;

// Engine (SPEC 6).

/** H1: fewest pieces, as a share of the level's targetRegions. */
export const COUNT_MIN_SHARE = 0.85;
/** Q6: no colour holds more than the larger of this share of all pieces ... */
export const COLOR_SHARE_MAX = 0.10;
/** ... and this many times the average share. */
export const COLOR_SHARE_FACTOR = 4;
/** Q7: most pairs of touching pieces that share a number, as a share of all pairs. */
export const SAME_NUMBER_PAIRS_MAX = 0.15;
/** Smallest inscribed radius of any piece, in working px (H3, and the check before vectorize). */
export const MIN_PIECE_RADIUS = 1.5;
/** "Keep this sharp": how many times denser the pieces are in the spot. */
export const FOCUS_WEIGHT = 3;
/** The extra weight ends at this many times the spot's radius (start). */
export const FOCUS_FEATHER = 1.5;
/** The segmenter's share of the progress bar (start). */
export const ENGINE_SEGMENT_SHARE = 0.75;
/** A preview that takes longer is made by the stub engine instead. */
export const PREVIEW_LIMIT_MS = 6000;

// New painting (SPEC 8.4).

/** After a change of step the new step takes no tap for this long: a double tap ends on nothing. */
export const STEP_SETTLE_MS = 350;

/** @typedef {import('./core/puzzle.js').LevelConfig} LevelConfig */

/**
 * The five levels, easiest first. Frozen: to vary one in a test, spread it into a new object.
 * @type {ReadonlyArray<Readonly<LevelConfig>>}
 */
export const LEVELS = Object.freeze([
  {
    id: 'easy', name: 'Easy', targetRegions: 150, colors: 12, workPixels: 800000,
    minRadius: 5.0, simplifyTol: 1.2, estimate: 'about 5 minutes',
    tagline: 'Done before your coffee cools.', hue: '#5fe3b3',
  },
  {
    id: 'medium', name: 'Medium', targetRegions: 500, colors: 18, workPixels: 1200000,
    minRadius: 4.0, simplifyTol: 1.0, estimate: 'about 15 minutes',
    tagline: 'A tiny vacation for your brain.', hue: '#5cc3ff',
  },
  {
    id: 'hard', name: 'Hard', targetRegions: 1500, colors: 24, workPixels: 1600000,
    minRadius: 3.0, simplifyTol: 0.8, estimate: 'about 45 minutes',
    tagline: 'Cancel one small plan.', hue: '#a27bff',
  },
  {
    id: 'ultra', name: 'Ultra', targetRegions: 4000, colors: 32, workPixels: 1900000,
    minRadius: 2.5, simplifyTol: 0.7, estimate: 'about 2 hours',
    tagline: 'Tell your family you love them.', hue: '#ff4fa8',
  },
  {
    id: 'insane', name: 'Insane', targetRegions: 10000, colors: 40, workPixels: 2400000,
    minRadius: 2.0, simplifyTol: 0.6, estimate: '5 hours or more',
    tagline: 'Ten thousand taps. Your finger will want a lawyer.', hue: '#ff4b1f',
  },
].map((level) => Object.freeze(level)));

/**
 * Look a level up by id.
 * @param {string} id
 * @returns {Readonly<LevelConfig>}
 * @throws {Error} on an unknown id
 */
export function levelById(id) {
  const level = LEVELS.find((l) => l.id === id);
  if (!level) throw new Error(`Unknown level "${id}"`);
  return level;
}

/**
 * Size of the working image for a photo at a level.
 *
 * Rule, in order:
 * 1. One scale for both sides, chosen so the area is about `level.workPixels`
 *    (small photos are scaled up, large ones down).
 * 2. If that puts the long side over 4096, the scale is reduced until it is 4096.
 *    The aspect ratio is kept and the image has fewer pixels than asked for. This
 *    starts at about 21:1 for easy and 7:1 for insane.
 * 3. If the short side is then under 64 (steeper than 64:1), it is raised to 64.
 *    Only here is the aspect ratio bent.
 *
 * @param {{workPixels: number}} level
 * @param {number} srcW source width in pixels, after orientation is applied
 * @param {number} srcH source height in pixels
 * @returns {{width: number, height: number}} integers, each from 64 to 4096
 */
export function workSize(level, srcW, srcH) {
  if (!(srcW > 0 && srcH > 0 && Number.isFinite(srcW) && Number.isFinite(srcH))) {
    throw new RangeError(`workSize needs a positive source size, got ${srcW} x ${srcH}`);
  }
  const areaScale = Math.sqrt(level.workPixels / (srcW * srcH));
  const scale = Math.min(areaScale, MAX_SIDE / Math.max(srcW, srcH));
  const side = (s) => Math.min(MAX_SIDE, Math.max(MIN_SIDE, Math.round(s * scale)));
  return { width: side(srcW), height: side(srcH) };
}
