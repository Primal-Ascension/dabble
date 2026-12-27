/**
 * The tap rule (SPEC 7.2, rulings S1 to S3): what each touch of one finger, or a pen, means to the game.
 *
 * Pure logic. No DOM, no timers and no clock: every handler takes the time in ms, on one clock for all of
 * them. The handlers fit the callbacks of gestures.js one to one. Each does to the game what the rule says
 * (tryFill, select) and returns a small object that tells the view what to show. The guide, with a wiring
 * example, is routing/out/tap-rule.md.
 *
 * Which touches are a tap, a stroke, a pan or a pinch is decided by gestures.js, and so is S1: it never
 * reports a finger that lands while a pen is down.
 */
import {
  AUTO_SELECT_GRACE_MS, CLEAR_HIT_PX, DOUBLE_TAP_FIT_SHARE, DOUBLE_TAP_MS, DOUBLE_TAP_PX, DOUBLE_TAP_ZOOM,
  MAX_ZOOM, NUMBER_FILL, NUMBER_LANDING_PX, SNAP_MAX_PX, SNAP_MAX_WORLD, STROKE_RADIUS_PX, TAP_SLOP_PX,
} from '../config.js';

const DEFAULTS = {
  AUTO_SELECT_GRACE_MS, CLEAR_HIT_PX, DOUBLE_TAP_FIT_SHARE, DOUBLE_TAP_MS, DOUBLE_TAP_PX, DOUBLE_TAP_ZOOM,
  MAX_ZOOM, NUMBER_FILL, NUMBER_LANDING_PX, SNAP_MAX_PX, SNAP_MAX_WORLD, STROKE_RADIUS_PX, TAP_SLOP_PX,
};

/** Shared, because a swipe makes hundreds of moves that paint nothing. */
const NOTHING = Object.freeze({ type: 'nothing', handled: false });
/** The tail of quick tapping: nothing to show, but gestures.js must not arm a double tap. */
const IGNORED = Object.freeze({ type: 'nothing', handled: true });

/**
 * What the view has to show. `handled` is the answer for gestures.js; only `land` and `tap` need it.
 * Points are in screen px, exactly as the handler got them.
 * @typedef {{type: 'nothing', handled: boolean}
 *   | {type: 'paint', handled: true, pieces: number[]}
 *   | {type: 'stroke', count: number}
 *   | {type: 'wrong', regionId: number, color: number, sx: number, sy: number}
 *   | {type: 'zoom', sx: number, sy: number, scale: number}
 *   | {type: 'fit'}
 *   | {type: 'pick', regionId: number, color: number}} TapResult
 */

/**
 * @typedef {Object} TapRule
 * @property {(sx: number, sy: number, ms: number) => TapResult} land shouldPaint: a first finger lands
 * @property {(sx: number, sy: number, ms: number) => TapResult} strokeMove onPaintMove
 * @property {(ms: number) => TapResult} strokeEnd onPaintEnd
 * @property {(sx: number, sy: number, ms: number) => TapResult} tap onTap; ms is when it lifted
 * @property {(sx: number, sy: number, ms: number) => TapResult} singleTap onSingleTap
 * @property {(sx: number, sy: number, ms: number) => TapResult} doubleTap onDoubleTap
 * @property {(sx: number, sy: number, ms: number) => TapResult} longPress onLongPress
 * @property {(event: {color: number, auto: boolean}, ms: number) => void} noteSelect the game's 'select'
 */

/**
 * @param {Object} options
 * @param {import('./game.js').Game} options.game
 * @param {{regionColor: Uint8Array, labelR: Float32Array}} options.puzzle the game's own puzzle
 * @param {() => number} options.getScale the camera's scale, CSS px per world px
 * @param {(sx: number, sy: number) => {x: number, y: number}} options.toWorld screen px to world px. The
 *   result is read at once and not kept, so it may be the same object each time
 * @param {() => boolean} [options.isPeeking] true while the photo is shown in place of the picture
 * @param {Partial<typeof DEFAULTS>} [options.constants] replaces values of config.js, for tests
 * @returns {TapRule}
 */
export function createTapRule({ game, puzzle, getScale, toWorld, isPeeking = () => false, constants = {} }) {
  const C = { ...DEFAULTS, ...constants };
  const { regionColor, labelR } = puzzle;

  const pick = { regionId: -1, eligible: false, distance: Infinity };
  const targets = new Int32Array(64); // one batch; a move that reaches more pieces asks again

  let landedAt = NaN; // so that a tap whose landing was never told is in nobody's tail
  // Where and when the last touch that painted lifted.
  let liftX = 0;
  let liftY = 0;
  let liftAt = -Infinity;
  let autoSelectAt = -Infinity;
  /** A tap that waits for singleTap or doubleTap: {regionId, color}, the colour being the selected one. */
  let waiting = null;
  /** The stroke whose finger is down: see land. */
  let stroke = null;

  /** Step 1. */
  const isClosed = () => isPeeking() || game.filledCount === game.total;
  const isUnpainted = (id) => id >= 0 && game.filled[id] === 0;

  /** Paint a piece. The paint starts at the finger if that is on the piece, else at its number. */
  function fill(id, x, y, ms) {
    return game.tryFill(id, game.regionAt(x, y) === id ? { x, y } : null, ms) === 'filled';
  }

  function noteLift(sx, sy, ms) {
    liftX = sx;
    liftY = sy;
    liftAt = ms;
  }

  /** Steps 4 and 6: paint the piece a tap means. Null when it means none that can be painted. */
  function paintNearest(sx, sy, ms) {
    const s = getScale();
    const { x, y } = toWorld(sx, sy);
    game.pickTarget(x, y, Math.min(C.SNAP_MAX_PX / s, C.SNAP_MAX_WORLD), pick, C.CLEAR_HIT_PX / s);
    if (!pick.eligible) return null;
    const id = pick.regionId; // `pick` is shared, and a handler of the fill may tap again
    if (!fill(id, x, y, ms)) return null;
    noteLift(sx, sy, ms);
    return { type: 'paint', handled: true, pieces: [id] };
  }

  /** Step 5: is a miss here only the end of a run of quick taps? */
  function isTail(sx, sy) {
    // No lower limit: a colour that changed while this finger was down was not the one it aimed with.
    if (landedAt - autoSelectAt <= C.AUTO_SELECT_GRACE_MS) return true;
    return landedAt - liftAt <= C.DOUBLE_TAP_MS && Math.hypot(sx - liftX, sy - liftY) <= C.DOUBLE_TAP_PX;
  }

  /** Step 6: the zoom of a double tap. The view keeps it within the camera's limits as well. */
  function zoomAbout(sx, sy) {
    const s = getScale();
    if (s >= C.DOUBLE_TAP_FIT_SHARE * C.MAX_ZOOM) return { type: 'fit' };
    const { x, y } = toWorld(sx, sy);
    const under = game.regionAt(x, y);
    const readable = under < 0 ? 0 : C.NUMBER_LANDING_PX / (C.NUMBER_FILL * labelR[under]);
    return { type: 'zoom', sx, sy, scale: Math.min(C.MAX_ZOOM, Math.max(C.DOUBLE_TAP_ZOOM * s, readable)) };
  }

  return {
    /** Step 2. `handled` true: this touch is a stroke, and its first piece is painted. */
    land(sx, sy, ms) {
      landedAt = ms;
      stroke = null;
      if (isClosed()) return NOTHING;
      const { x, y } = toWorld(sx, sy);
      const under = game.regionAt(x, y);
      const color = game.selectedColor;
      if (!isUnpainted(under) || regionColor[under] !== color) return NOTHING;
      // Before the fill: if this is the colour's last piece, the fill changes the colour and ends the stroke.
      stroke = {
        color,
        live: true, // false once the selected colour has changed, until the finger lifts
        wide: false, // true once the finger has moved the slop
        landX: sx, landY: sy, // screen px
        x, y, // the finger's last place in world px, which holds even if the camera moves
        sx, sy,
        count: 1,
      };
      fill(under, x, y, ms);
      return { type: 'paint', handled: true, pieces: [under] };
    },

    /** Step 7. */
    strokeMove(sx, sy, ms) {
      if (!stroke) return NOTHING;
      const now = stroke; // a handler of a fill may end the stroke
      now.sx = sx;
      now.sy = sy;
      if (game.selectedColor !== now.color) now.live = false;
      if (!now.live) return NOTHING;
      // The same test as in gestures.js, where a finger that has moved exactly the slop is still.
      if (!now.wide && Math.hypot(sx - now.landX, sy - now.landY) <= C.TAP_SLOP_PX) return NOTHING;
      now.wide = true;

      const { x, y } = toWorld(sx, sy);
      const { x: fromX, y: fromY } = now;
      now.x = x;
      now.y = y;
      // During a peek the finger is followed, so that the end of the peek does not paint all it passed.
      if (isClosed()) return NOTHING;

      const radius = C.STROKE_RADIUS_PX / getScale();
      const pieces = [];
      let n = targets.length;
      while (n === targets.length && now.live) {
        n = game.strokeTargets(fromX, fromY, x, y, radius, targets);
        const before = pieces.length;
        for (let i = 0; i < n && now.live; i++) {
          if (fill(targets[i], x, y, ms)) pieces.push(targets[i]);
          // Asked after every piece: a handler may change the colour, and the rest would be wrong taps.
          if (game.selectedColor !== now.color) now.live = false;
        }
        if (pieces.length === before) break;
      }
      if (pieces.length === 0) return NOTHING;
      now.count += pieces.length;
      return { type: 'paint', handled: true, pieces };
    },

    /** The end of a stroke: the finger lifts, a second one lands, or the view ends it early. */
    strokeEnd(ms) {
      if (!stroke) return NOTHING;
      const { count, sx, sy } = stroke;
      stroke = null;
      noteLift(sx, sy, ms);
      return { type: 'stroke', count };
    },

    /** Steps 4 and 5. `handled` true: no double tap may start with this tap, and no singleTap follows. */
    tap(sx, sy, ms) {
      waiting = null;
      if (isClosed()) return NOTHING;
      const painted = paintNearest(sx, sy, ms);
      if (painted) return painted;
      if (isTail(sx, sy)) return IGNORED;
      const { x, y } = toWorld(sx, sy);
      waiting = { regionId: game.regionAt(x, y), color: game.selectedColor };
      return NOTHING;
    },

    /** Step 5, the tap stands: a miss on an unpainted piece counts now. */
    singleTap(sx, sy, ms) {
      const missed = waiting;
      waiting = null;
      if (!missed || isClosed()) return NOTHING;
      const { regionId } = missed;
      if (game.selectedColor !== missed.color || !isUnpainted(regionId)) return NOTHING;
      if (game.tryFill(regionId, null, ms) !== 'wrong') return NOTHING;
      return { type: 'wrong', regionId, color: regionColor[regionId], sx, sy };
    },

    /** Step 6. While the photo is peeked at, and on a finished picture, it only zooms (S2). */
    doubleTap(sx, sy, ms) {
      waiting = null;
      const painted = isClosed() ? null : paintNearest(sx, sy, ms);
      return painted || zoomAbout(sx, sy);
    },

    /** Step 8. */
    longPress(sx, sy) {
      if (isClosed()) return NOTHING;
      const { x, y } = toWorld(sx, sy);
      const regionId = game.regionAt(x, y);
      if (!isUnpainted(regionId)) return NOTHING;
      const color = regionColor[regionId];
      if (color === game.selectedColor || !game.select(color)) return NOTHING;
      return { type: 'pick', regionId, color };
    },

    noteSelect({ color, auto }, ms) {
      if (auto) autoSelectAt = ms;
      // Also seen by strokeMove, except for a colour that is changed and changed back between two moves.
      if (stroke && color !== stroke.color) stroke.live = false;
    },
  };
}
