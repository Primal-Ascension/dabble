/**
 * Draws the picture (SPEC 7.2, "What is drawn"). One routine, `drawRect`, draws layers 1 to 6 for
 * any rectangle at any scale into any 2D context. The crisp bitmap, the whole-picture bitmap,
 * exports and the replay all go through it, so a patch looks exactly like a full redraw.
 *
 * createRenderer knows how things look. createBitmap keeps one canvas up to date with it: redraws
 * in slices, and small patches at once.
 */
import {
  BEACON_MAX_LEFT, BEACON_PX, HIGHLIGHT_GAP, LINE_FULL_AT_PX, LINE_MAX_ALPHA, LINE_MAX_PX, LINE_MIN_ALPHA,
  LINE_MIN_PX, LINE_THIN_AT_PX, NUMBER_FILL, NUMBER_MAX_PX, NUMBER_MIN_PX, NUMBER_SELECTED_MIN_PX, PAPER_GAP,
  PAPER_SHIFT_MAX, PATTERN_MIN_PX, SEAM_STROKE_DEVICE_PX,
} from '../config.js';
import { deltaE, oklabToSrgb8, srgb8ToOklab } from '../core/color.js';
import { OUTSIDE, appendArc, buildRegionPath, colorCss } from '../core/puzzle.js';
import { context2d, createCanvas, releaseCanvas } from '../intake/image.js';
import { createPieceFinder, createPuzzleIndex } from './puzzle-index.js';

/** @typedef {import('../core/puzzle.js').Puzzle} Puzzle */
/** @typedef {import('./puzzle-index.js').PuzzleIndex} PuzzleIndex */
/**
 * Where the picture lies in a bitmap: pixel = world * s + o. sx and sy differ by a hair where the
 * picture has to fill a whole number of pixels.
 * @typedef {{sx: number, sy: number, ox: number, oy: number, dpr: number}} View
 */

/** Layers 1 to 4: paper, paint, highlight, outlines. */
export const BASE = 1;
/** Layers 5 and 6: numbers, beacons. */
export const DETAIL = 2;
export const ALL = BASE | DETAIL;

/** The token --paper (css/tokens.css); a unit test holds the two together. */
export const PAPER = [255, 253, 248];
/** The faint cool tint: how far it moves the paper in OKLab. */
const TINT = [-0.009, -0.001, -0.013];
/** Grain: how far a grain may lie from the paper, in sRGB bytes, and the side of its tile. */
const GRAIN = 2.2;
const GRAIN_TILE = 128;

/**
 * Highlight tones: 0.17 or more from the paper however dark it gets, and 0.30 or more from each other, so that no
 * paint is near two of them. Photos often hold gold and sky blue, hardly ever the magenta: over 20 paintings of the
 * app's samples it stays 0.17 or more from every paint, where the other two came as near as 0.01 and 0.05.
 */
const TONES = [[255, 194, 26], [91, 157, 255], [255, 30, 255]];
/** Taken only when a paint lies near each of those, as in a flower of pink, gold and violet: 0.24 or more from all three. */
const SPARE_TONE = [0, 195, 30];
/** Stripes on selected pieces: distance of two stripes, and the shares of paint in ground and stripe. */
const STRIPE_PX = 7;
const GROUND_SHARE = 0.28;
const STRIPE_SHARE = 0.75;

const LINE_INK = [70, 78, 99];
const NUMBER_INK = [90, 97, 113];
const NUMBER_INK_SELECTED = '#0d1220';
/** Outlines of selected pieces are this many times wider, and this far from the paper in OKLab. */
const STRONG_WIDTH = 1.9;
const STRONG_GAP = 0.32;
const FONT = 'ui-rounded, "SF Pro Rounded", system-ui, -apple-system, "Segoe UI", sans-serif';
/** Outlines are stroked in groups, each group always whole, so that a patch gives the same pixels. */
const GROUP_WORLD = 32;

const css = (rgb) => `rgb(${rgb.map(Math.round).join(',')})`;
const mix = (a, b, share) => a.map((v, i) => v + (b[i] - v) * share);
const toLab = (rgb) => {
  const lab = [0, 0, 0];
  srgb8ToOklab(Math.round(rgb[0]), Math.round(rgb[1]), Math.round(rgb[2]), lab);
  return lab;
};
const gap = (p, q) => deltaE(p[0], p[1], p[2], q[0], q[1], q[2]);

/**
 * The paper for a palette: tinted, and darkened until it keeps PAPER_GAP from every colour.
 * @param {Uint8Array} palette K*3
 * @returns {number[]} sRGB bytes
 */
export function choosePaper(palette) {
  const paints = [];
  for (let k = 0; k < palette.length; k += 3) paints.push(toLab([palette[k], palette[k + 1], palette[k + 2]]));
  const [L, a, b] = toLab(PAPER).map((v, i) => v + TINT[i]);
  let best = 0;
  let bestGap = -1;
  for (let step = 0; step <= Math.round(PAPER_SHIFT_MAX * 100); step++) {
    const nearest = Math.min(...paints.map((p) => gap(p, [L - step / 100, a, b])));
    if (nearest > bestGap) {
      best = step;
      bestGap = nearest;
    }
    if (nearest >= PAPER_GAP) break;
  }
  const rgb = [0, 0, 0];
  oklabToSrgb8(L - best / 100, a, b, rgb);
  return rgb;
}

/**
 * The highlight tone for small selected pieces.
 * @param {number[]} paint sRGB bytes
 * @param {ArrayLike<number>} [palette] all the paints, three bytes each: painted pieces lie next to the
 *   highlighted ones, so of the tones that are far enough from `paint` the one furthest from all counts
 * @returns {number[]} sRGB bytes
 */
export function chooseTone(paint, palette = paint) {
  const lab = toLab(paint);
  let best = null;
  let bestGap = -1;
  for (const tone of [...TONES, SPARE_TONE]) {
    if (tone === SPARE_TONE && bestGap >= HIGHLIGHT_GAP) break;
    const toneLab = toLab(tone);
    if (gap(lab, toneLab) < HIGHLIGHT_GAP) continue; // true of one tone at most
    let least = Infinity;
    for (let i = 0; i < palette.length; i += 3) least = Math.min(least, gap(toneLab, toLab([palette[i], palette[i + 1], palette[i + 2]])));
    if (least > bestGap) {
      best = tone;
      bestGap = least;
    }
  }
  return best;
}

/**
 * Width and opacity of outlines (SPEC 7.2): thin and faint where pieces are small on screen.
 * @param {Puzzle} puzzle
 * @param {number} scale CSS px per world px
 * @returns {{width: number, alpha: number}} width in CSS px
 */
export function lineStyle({ width, height, regionCount }, scale) {
  const d = scale * Math.sqrt((width * height) / regionCount);
  const t = Math.min(1, Math.max(0, Math.log(d / LINE_THIN_AT_PX) / Math.log(LINE_FULL_AT_PX / LINE_THIN_AT_PX)));
  return {
    width: LINE_MIN_PX + t * (LINE_MAX_PX - LINE_MIN_PX),
    alpha: LINE_MIN_ALPHA + t * (LINE_MAX_ALPHA - LINE_MIN_ALPHA),
  };
}

/** Height of the digits in CSS px, or 0 when the number does not show. */
export function numberHeight(labelR, scale, selected) {
  const h = Math.min(NUMBER_MAX_PX, NUMBER_FILL * labelR * scale);
  if (h < NUMBER_MIN_PX) return 0;
  return selected ? Math.max(NUMBER_SELECTED_MIN_PX, h) : h;
}

/** Ink that reads on the paper, however dark that is. */
function inkOn(ink, paper) {
  const shift = toLab(PAPER)[0] - toLab(paper)[0];
  return ink.map((v) => v * Math.max(0.3, 1 - shift * 2.2));
}

/**
 * @param {Puzzle} puzzle
 * @param {Object} options
 * @param {Uint8Array} options.filled N, live: the renderer reads it at every draw. After a change
 *   call `touch`, or `touchAll`
 * @param {PuzzleIndex} [options.index]
 * @param {'open' | 'all'} [options.outlines] 'all' draws them between painted pieces too
 * @param {boolean} [options.details] false leaves out numbers and beacons
 */
export function createRenderer(puzzle, { filled, index = createPuzzleIndex(puzzle), outlines = 'open', details = true }) {
  const { width, height, regionCount, colorCount, regionColor, labelX, labelY, labelR, arcA, arcB, palette } = puzzle;
  const { arcBox } = index;
  const find = createPieceFinder(puzzle, index);
  const paints = Array.from({ length: colorCount }, (_, k) => colorCss(puzzle, k));
  const paper = choosePaper(palette);
  const lineInk = css(inkOn(LINE_INK, paper));
  const numberInk = css(inkOn(NUMBER_INK, paper));
  const numbers = Array.from({ length: colorCount }, (_, k) => String(k + 1));
  const maxR = labelR.reduce((m, r) => Math.max(m, r), 0);

  let selected = -1;
  let left = Infinity; // unpainted pieces of the selected colour
  let look = null; // of the selected colour
  let paperFill = null;
  const stripes = new Map(); // by device px ratio, for the selected colour

  // --- paths --------------------------------------------------------------------------------------

  const paths = new Array(regionCount);
  function pathOf(id) {
    if (!paths[id]) {
      paths[id] = new Path2D();
      buildRegionPath(puzzle, id, paths[id]);
    }
    return paths[id];
  }

  // Groups of outlines: an arc belongs to the group in whose square its box begins.
  const cols = Math.ceil((width + 1) / GROUP_WORLD);
  const groupOf = new Uint32Array(arcA.length);
  const groups = [];
  {
    const at = new Map();
    for (let a = 0; a < arcA.length; a++) {
      const key = Math.floor(arcBox[a * 4 + 1] / GROUP_WORLD) * cols + Math.floor(arcBox[a * 4] / GROUP_WORLD);
      if (!at.has(key)) {
        at.set(key, groups.length);
        groups.push({ arcs: [], x0: Infinity, y0: Infinity, x1: 0, y1: 0, stale: true, plain: null, strong: null });
      }
      const g = groups[at.get(key)];
      groupOf[a] = at.get(key);
      g.arcs.push(a);
      g.x0 = Math.min(g.x0, arcBox[a * 4]);
      g.y0 = Math.min(g.y0, arcBox[a * 4 + 1]);
      g.x1 = Math.max(g.x1, arcBox[a * 4 + 2]);
      g.y1 = Math.max(g.y1, arcBox[a * 4 + 3]);
    }
  }

  const isLit = (id) => id !== OUTSIDE && !filled[id] && regionColor[id] === selected;

  function refreshGroup(g) {
    g.stale = false;
    g.plain = g.strong = null;
    for (const a of g.arcs) {
      const A = arcA[a];
      const B = arcB[a];
      if (filled[A] && (B === OUTSIDE || filled[B]) && !(outlines === 'all' && B !== OUTSIDE)) continue;
      const kind = isLit(A) || isLit(B) ? 'strong' : 'plain';
      if (!g[kind]) g[kind] = new Path2D();
      appendArc(g[kind], puzzle, a + 1, true);
    }
  }

  const touchArcs = (id) => {
    for (let i = index.pieceArcStart[id]; i < index.pieceArcStart[id + 1]; i++) groups[groupOf[index.pieceArcs[i]]].stale = true;
  };

  // --- fills that repeat ---------------------------------------------------------------------------

  /** A repeating fill, made from `side` x `side` pixels that `draw` paints. */
  function pattern(ctx, side, draw) {
    const tile = createCanvas(side, side);
    draw(context2d(tile), side);
    const fill = ctx.createPattern(tile, 'repeat');
    releaseCanvas(tile);
    return fill;
  }

  function paperOf(ctx) {
    if (!paperFill) {
      paperFill = pattern(ctx, GRAIN_TILE, (c, side) => {
        const image = c.createImageData(side, side);
        let seed = 20261225;
        for (let i = 0; i < image.data.length; i += 4) {
          seed = Math.imul(seed ^ (seed >>> 15), 0x2c1b3c6d) + 0x6d2b79f5 | 0;
          const grain = (((seed >>> 8) & 1023) / 1023 * 2 - 1) * GRAIN;
          for (let k = 0; k < 3; k++) image.data[i + k] = paper[k] + grain;
          image.data[i + 3] = 255;
        }
        c.putImageData(image, 0, 0);
      });
    }
    return paperFill;
  }

  function lookOf(k) {
    const paint = Array.from(palette.subarray(k * 3, k * 3 + 3));
    const tone = chooseTone(paint, palette);
    // Pale paint would vanish on the paper, so its stripes and outline take the highlight tone.
    const pale = gap(toLab(paint), toLab(paper)) < HIGHLIGHT_GAP;
    const main = pale ? tone : paint;
    let outline = main;
    while (gap(toLab(outline), toLab(paper)) < STRONG_GAP) outline = mix(outline, [0, 0, 0], 0.06);
    return {
      tone: css(tone),
      ground: css(mix(paper, main, GROUND_SHARE)),
      stripe: css(mix(paper, main, STRIPE_SHARE)),
      outline: css(outline),
    };
  }

  function stripesOf(ctx, dpr) {
    if (!stripes.has(dpr)) {
      const side = Math.round(STRIPE_PX * Math.SQRT2 * dpr);
      stripes.set(dpr, pattern(ctx, side, (c) => {
        c.fillStyle = look.ground;
        c.fillRect(0, 0, side, side);
        c.strokeStyle = look.stripe;
        c.lineWidth = side * 0.32;
        c.beginPath();
        for (let i = -1; i <= 1; i++) {
          c.moveTo(i * side - side, side * 2);
          c.lineTo(i * side + side * 2, -side);
        }
        c.stroke();
      }));
    }
    return stripes.get(dpr);
  }

  // --- numbers --------------------------------------------------------------------------------------

  const digitShare = {}; // digit height as a share of the font size, by weight
  function setFont(ctx, weight, digitPx) {
    if (!digitShare[weight]) {
      ctx.font = `${weight} 200px ${FONT}`;
      digitShare[weight] = ctx.measureText('0').actualBoundingBoxAscent / 200 || 0.7;
    }
    ctx.font = `${weight} ${(digitPx / digitShare[weight]).toFixed(2)}px ${FONT}`;
  }

  /** One number, on whole pixels so that a shifted bitmap has the same digits. */
  function putNumber(ctx, id, x, y, digitPx, lit) {
    const text = numbers[regionColor[id]];
    const px = Math.round(x);
    const py = Math.round(y + digitPx / 2);
    if (lit) {
      // A rim of paper keeps the number readable on every pattern and tone.
      ctx.lineWidth = digitPx * 0.32;
      ctx.strokeText(text, px, py);
    }
    ctx.fillText(text, px, py);
  }

  function numberPen(ctx, lit, digitPx) {
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = css(paper);
    ctx.fillStyle = lit ? NUMBER_INK_SELECTED : numberInk;
    setFont(ctx, lit ? 800 : 600, digitPx);
  }

  function drawNumbers(ctx, view, ids, x0, y0, x1, y1) {
    const scale = view.sx / view.dpr;
    if (maxR * scale * NUMBER_FILL < NUMBER_MIN_PX) return 0;
    // By size, because changing the font costs more than drawing with it.
    const sizes = new Map();
    for (const id of ids) {
      if (filled[id]) continue;
      const lit = regionColor[id] === selected;
      const h = numberHeight(labelR[id], scale, lit);
      if (h === 0) continue;
      const digitPx = Math.round(h * view.dpr);
      const x = labelX[id] * view.sx + view.ox;
      const y = labelY[id] * view.sy + view.oy;
      if (x + digitPx * 1.2 < x0 || x - digitPx * 1.2 > x1 || y + digitPx < y0 || y - digitPx > y1) continue;
      const key = lit ? -digitPx : digitPx;
      if (!sizes.has(key)) sizes.set(key, []);
      sizes.get(key).push(id);
    }
    let drawn = 0;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    for (const key of [...sizes.keys()].sort((a, b) => b - a)) { // selected ones last, on top
      const digitPx = Math.abs(key);
      numberPen(ctx, key < 0, digitPx);
      for (const id of sizes.get(key)) {
        putNumber(ctx, id, labelX[id] * view.sx + view.ox, labelY[id] * view.sy + view.oy, digitPx, key < 0);
        drawn++;
      }
    }
    return drawn;
  }

  const showsBeacon = (id, scale) => 2 * labelR[id] * scale < PATTERN_MIN_PX;
  const hasBeacons = () => details && selected >= 0 && left <= BEACON_MAX_LEFT;

  function eachBeacon(scale, visit) {
    if (!hasBeacons()) return;
    for (let i = index.colorStart[selected]; i < index.colorStart[selected + 1]; i++) {
      const id = index.colorPieces[i];
      if (!filled[id] && showsBeacon(id, scale)) visit(id);
    }
  }

  function drawBeacons(ctx, view) {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    eachBeacon(view.sx / view.dpr, (id) => {
      const x = Math.round(labelX[id] * view.sx + view.ox);
      const y = Math.round(labelY[id] * view.sy + view.oy);
      for (const [color, w] of [['#ffffff', 3.6], [NUMBER_INK_SELECTED, 1.8]]) {
        ctx.strokeStyle = color;
        ctx.lineWidth = w * view.dpr;
        ctx.beginPath();
        ctx.arc(x, y, ((BEACON_PX - 1.8) / 2) * view.dpr, 0, 2 * Math.PI);
        ctx.stroke();
      }
    });
  }

  // --- the one drawing routine ------------------------------------------------------------------------

  /** Fill one selected piece: stripes, or the plain tone when it is small. World transform is set. */
  function fillLit(ctx, view, id) {
    if (2 * labelR[id] * (view.sx / view.dpr) >= PATTERN_MIN_PX) {
      const fill = stripesOf(ctx, view.dpr);
      fill.setTransform(new DOMMatrix([1 / view.sx, 0, 0, 1 / view.sy, 0, 0]));
      ctx.fillStyle = fill;
    } else {
      ctx.fillStyle = look.tone;
    }
    ctx.fill(pathOf(id), 'evenodd');
  }

  const toWorldPx = (ctx, view) => ctx.setTransform(view.sx, 0, 0, view.sy, view.ox, view.oy);

  function linePen(ctx, view, strong) {
    const style = lineStyle(puzzle, view.sx / view.dpr);
    const px = style.width * view.dpr * (strong ? STRONG_WIDTH : 1);
    ctx.lineWidth = px / view.sx;
    ctx.lineJoin = 'round';
    ctx.lineCap = px >= 1.4 ? 'round' : 'butt'; // the notch at a junction shows only on wide lines
    ctx.strokeStyle = strong ? look.outline : lineInk;
    ctx.globalAlpha = strong ? 1 : style.alpha;
  }

  /** How far a line or a seam may reach over the outline, in bitmap px. */
  const reach = (view) => Math.ceil((lineStyle(puzzle, view.sx / view.dpr).width * view.dpr * STRONG_WIDTH) / 2) + 1;

  /**
   * Draw a rectangle of the bitmap again, from the paper up. Outside the picture nothing is drawn.
   * @param {CanvasRenderingContext2D} ctx
   * @param {View} view
   * @param {number} x0 whole bitmap px
   * @param {number} y0
   * @param {number} x1
   * @param {number} y1
   * @param {number} [layers] BASE, DETAIL or ALL
   * @returns {number} a measure of the work done, in pieces
   */
  function drawRect(ctx, view, x0, y0, x1, y1, layers = ALL) {
    // Only pixels that lie wholly in the picture: half a pixel of paper at its edge would show.
    x0 = Math.max(x0, Math.ceil(view.ox - 1e-3));
    y0 = Math.max(y0, Math.ceil(view.oy - 1e-3));
    x1 = Math.min(x1, Math.floor(view.ox + width * view.sx + 1e-3));
    y1 = Math.min(y1, Math.floor(view.oy + height * view.sy + 1e-3));
    if (x1 <= x0 || y1 <= y0) return 0;
    // A number with its rim may stand out of its piece's box by a hair.
    const r = reach(view) + (layers & DETAIL ? 4 * view.dpr : 0);
    const wx0 = (x0 - r - view.ox) / view.sx;
    const wy0 = (y0 - r - view.oy) / view.sy;
    const wx1 = (x1 + r - view.ox) / view.sx;
    const wy1 = (y1 + r - view.oy) / view.sy;
    let work = 1;

    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.beginPath();
    ctx.rect(x0, y0, x1 - x0, y1 - y0);
    ctx.clip();
    const ids = find(wx0, wy0, wx1, wy1);

    if (layers & BASE) {
      // The grain is tied to the picture, so that a shifted bitmap has the same paper.
      ctx.translate(view.ox, view.oy);
      ctx.fillStyle = paperOf(ctx);
      ctx.fillRect(x0 - view.ox, y0 - view.oy, x1 - x0, y1 - y0);

      toWorldPx(ctx, view);
      ctx.lineWidth = SEAM_STROKE_DEVICE_PX / view.sx;
      ctx.lineJoin = 'round';
      for (const id of ids) {
        if (!filled[id]) continue;
        ctx.fillStyle = ctx.strokeStyle = paints[regionColor[id]];
        ctx.fill(pathOf(id), 'evenodd');
        ctx.stroke(pathOf(id));
        work++;
      }
      if (selected >= 0) {
        for (const id of ids) {
          if (!isLit(id)) continue;
          fillLit(ctx, view, id);
          work++;
        }
      }
      for (const strong of selected >= 0 ? [false, true] : [false]) {
        linePen(ctx, view, strong);
        for (const g of groups) {
          if (g.x0 > wx1 || g.x1 < wx0 || g.y0 > wy1 || g.y1 < wy0) continue;
          if (g.stale) refreshGroup(g);
          const path = strong ? g.strong : g.plain;
          if (!path) continue;
          ctx.stroke(path);
          work += g.arcs.length * 0.3;
        }
      }
      ctx.globalAlpha = 1;
    }

    if ((layers & DETAIL) && details) {
      work += drawNumbers(ctx, view, ids, x0, y0, x1, y1) * 0.2;
      drawBeacons(ctx, view);
    }
    ctx.restore();
    return work;
  }

  /**
   * One piece as it looks unpainted, alone on a clear canvas: what the effects peel off or shake.
   * @param {CanvasRenderingContext2D} ctx
   * @param {View} view
   * @param {number} id
   * @param {boolean} lit show it as a piece of the selected colour
   */
  function drawPiece(ctx, view, id, lit) {
    ctx.save();
    toWorldPx(ctx, view);
    ctx.save();
    ctx.clip(pathOf(id), 'evenodd');
    if (lit && look) {
      fillLit(ctx, view, id);
    } else {
      ctx.setTransform(1, 0, 0, 1, view.ox, view.oy);
      ctx.fillStyle = paperOf(ctx);
      ctx.fillRect(-view.ox, -view.oy, ctx.canvas.width, ctx.canvas.height);
    }
    ctx.restore();
    linePen(ctx, view, lit && look !== null);
    ctx.stroke(pathOf(id));
    ctx.globalAlpha = 1;
    const h = numberHeight(labelR[id], view.sx / view.dpr, lit);
    if (h > 0) {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      const digitPx = Math.round(h * view.dpr);
      numberPen(ctx, lit, digitPx);
      putNumber(ctx, id, labelX[id] * view.sx + view.ox, labelY[id] * view.sy + view.oy, digitPx, lit);
    }
    ctx.restore();
  }

  /**
   * The part of a bitmap that changes with a piece: its arcs, its number and its beacon, and the
   * width of the lines. Whole pixels.
   * @param {View} view
   * @param {number} id
   * @returns {number[]} x0, y0, x1, y1
   */
  function pieceRect(view, id) {
    let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
    for (let i = index.pieceArcStart[id]; i < index.pieceArcStart[id + 1]; i++) {
      const b = index.pieceArcs[i] * 4;
      x0 = Math.min(x0, arcBox[b] * view.sx);
      y0 = Math.min(y0, arcBox[b + 1] * view.sy);
      x1 = Math.max(x1, arcBox[b + 2] * view.sx);
      y1 = Math.max(y1, arcBox[b + 3] * view.sy);
    }
    const scale = view.sx / view.dpr;
    const h = details ? numberHeight(labelR[id], scale, true) : 0;
    // Two digits are 1.3 times as wide as high, and the rim adds a sixth on each side.
    const half = Math.max(h * 0.95, details && showsBeacon(id, scale) ? BEACON_PX / 2 + 1 : 0) * view.dpr;
    const x = labelX[id] * view.sx;
    const y = labelY[id] * view.sy;
    const r = reach(view);
    return [
      Math.floor(view.ox + Math.min(x0 - r, x - half - 1)), Math.floor(view.oy + Math.min(y0 - r, y - half - 1)),
      Math.ceil(view.ox + Math.max(x1 + r, x + half + 1)), Math.ceil(view.oy + Math.max(y1 + r, y + half + 1)),
    ];
  }

  return {
    paper: css(paper),
    width,
    height,
    drawRect,
    drawPiece,
    pieceRect,
    /** Is there anything in layers 5 and 6 at this scale? */
    hasDetail: (view) => details && (hasBeacons() || maxR * (view.sx / view.dpr) * NUMBER_FILL >= NUMBER_MIN_PX),
    /** A piece was painted. */
    touch: touchArcs,
    /** Many pieces were painted. */
    touchAll() {
      for (const g of groups) g.stale = true;
    },
    /**
     * Light up a colour; -1 for none.
     * @param {number} k
     */
    select(k) {
      if (k === selected) return;
      for (const c of [selected, k]) {
        if (c < 0) continue;
        for (let i = index.colorStart[c]; i < index.colorStart[c + 1]; i++) touchArcs(index.colorPieces[i]);
      }
      stripes.clear();
      selected = k;
      look = k >= 0 ? lookOf(k) : null;
    },
    /** @param {number} count unpainted pieces of the selected colour: decides on beacons */
    setLeft(count) { left = count; },
    /** Pieces that carry a beacon at this scale. */
    beacons(scale) {
      const ids = [];
      eachBeacon(scale, (id) => ids.push(id));
      return ids;
    },
    /** iPadOS may have emptied every canvas, the small ones too: make the repeating fills again. */
    refresh() {
      paperFill = null;
      stripes.clear();
    },
  };
}

/** A View in which the picture fills a bitmap of w x h pixels. */
export function wholeView(puzzle, w, h, dpr) {
  return { sx: w / puzzle.width, sy: h / puzzle.height, ox: 0, oy: 0, dpr };
}

// --- a canvas that is kept up to date ----------------------------------------------------------------

/** Pieces in one cell of a bitmap, about: small enough that a tap never waits long for a cell. */
const CELL_PIECES = 120;
const STALE = 0;
const HAS_BASE = 1;
const DONE = 2;

/**
 * One canvas showing the picture, redrawn cell by cell. Three passes, each from the middle out:
 * layers 1 to 4 over the near part, then their numbers and beacons, then the rest.
 * @param {HTMLCanvasElement} canvas sized by the caller
 * @param {ReturnType<typeof createRenderer>} renderer
 * @param {Puzzle} puzzle
 */
export function createBitmap(canvas, renderer, puzzle) {
  const ctx = context2d(canvas);
  let view = null;
  let near = null; // x0, y0, x1, y1 of the part that is wanted first
  let cell = 0;
  let cols = 0;
  let rows = 0;
  let levels = new Uint8Array(0);
  let order = [];
  let baseLeft = 0; // near cells without layers 1 to 4
  let nearLeft = 0; // near cells not done
  let openLeft = 0; // cells not done

  const cellRect = (i) => {
    const x = (i % cols) * cell;
    const y = Math.floor(i / cols) * cell;
    return [x, y, Math.min(canvas.width, x + cell), Math.min(canvas.height, y + cell)];
  };
  const meets = (a, b) => a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1];
  const isNear = (i) => meets(cellRect(i), near);

  function layOut(newView, newNear) {
    view = newView;
    near = newNear || [0, 0, canvas.width, canvas.height];
    const piece = view.sx * Math.sqrt((puzzle.width * puzzle.height) / puzzle.regionCount);
    cell = Math.round(Math.min(768, Math.max(160, piece * Math.sqrt(CELL_PIECES))) / 32) * 32;
    cols = Math.ceil(canvas.width / cell);
    rows = Math.ceil(canvas.height / cell);
    levels = new Uint8Array(cols * rows);
    const cx = (near[0] + near[2]) / 2;
    const cy = (near[1] + near[3]) / 2;
    const away = (i) => {
      const [x0, y0, x1, y1] = cellRect(i);
      return Math.hypot((x0 + x1) / 2 - cx, (y0 + y1) / 2 - cy);
    };
    order = Array.from(levels, (_, i) => i).sort((a, b) => away(a) - away(b));
    const picture = [view.ox, view.oy, view.ox + puzzle.width * view.sx, view.oy + puzzle.height * view.sy];
    for (const i of order) if (!meets(cellRect(i), picture)) levels[i] = DONE;
  }

  function count() {
    baseLeft = 0;
    nearLeft = 0;
    openLeft = 0;
    for (let i = 0; i < levels.length; i++) {
      if (levels[i] === DONE) continue;
      openLeft++;
      if (!isNear(i)) continue;
      nearLeft++;
      if (levels[i] === STALE) baseLeft++;
    }
  }

  function clearOutside() {
    const x0 = Math.ceil(view.ox - 1e-3);
    const y0 = Math.ceil(view.oy - 1e-3);
    const x1 = Math.floor(view.ox + puzzle.width * view.sx + 1e-3);
    const y1 = Math.floor(view.oy + puzzle.height * view.sy + 1e-3);
    const { width: w, height: h } = canvas;
    if (x0 > 0) ctx.clearRect(0, 0, x0, h);
    if (y0 > 0) ctx.clearRect(0, 0, w, y0);
    if (x1 < w) ctx.clearRect(x1, 0, w - x1, h);
    if (y1 < h) ctx.clearRect(0, y1, w, h - y1);
  }

  function drawCell(i, layers, level) {
    const [x0, y0, x1, y1] = cellRect(i);
    levels[i] = level;
    if (level === DONE) {
      openLeft--;
      if (isNear(i)) nearLeft--;
    }
    return renderer.drawRect(ctx, view, x0, y0, x1, y1, layers);
  }

  const bitmap = {
    canvas,
    ctx,
    get view() { return view; },
    /** Layers 1 to 4 are there over the whole near part. */
    get baseDone() { return baseLeft === 0; },
    /** All layers are. */
    get nearDone() { return nearLeft === 0; },
    get done() { return openLeft === 0; },

    /** Start again on an empty canvas. */
    reset(newView, newNear) {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      layOut(newView, newNear);
      count();
    },

    /**
     * Show another part of the picture, or another scale. What is there is moved along: after a pan
     * it stays as it is, after a zoom it stands in until its cell is drawn again.
     */
    moveTo(newView, newNear) {
      const old = view;
      if (!old) {
        bitmap.reset(newView, newNear);
        return;
      }
      const k = newView.sx / old.sx;
      const dx = newView.ox - old.ox * k;
      const dy = newView.oy - old.oy * k;
      const same = k === 1 && Number.isInteger(dx) && Number.isInteger(dy);
      const was = { levels, cols, rows, cell };
      if (!same || dx !== 0 || dy !== 0) {
        ctx.save();
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.globalCompositeOperation = 'copy';
        ctx.imageSmoothingEnabled = !same;
        ctx.drawImage(canvas, dx, dy, canvas.width * k, canvas.height * k);
        ctx.restore();
      }
      layOut(newView, newNear);
      if (same) {
        // A new cell is done when all it shows was done before.
        for (let i = 0; i < levels.length; i++) {
          const [x0, y0, x1, y1] = cellRect(i);
          if (x0 - dx < 0 || y0 - dy < 0 || x1 - dx > canvas.width || y1 - dy > canvas.height) continue;
          let whole = true;
          for (let r = Math.floor((y0 - dy) / was.cell); whole && r * was.cell < y1 - dy; r++) {
            for (let c = Math.floor((x0 - dx) / was.cell); c * was.cell < x1 - dx; c++) {
              if (was.levels[r * was.cols + c] !== DONE) whole = false;
            }
          }
          if (whole) levels[i] = DONE;
        }
      }
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      clearOutside();
      count();
    },

    /** Everything is out of date; what is there stays until it is drawn over. */
    invalidate() {
      if (!view) return;
      layOut(view, near);
      count();
    },

    /** Everything inside a rectangle is out of date. */
    invalidateRect(rect) {
      for (let i = 0; i < levels.length; i++) if (levels[i] !== STALE && meets(cellRect(i), rect)) levels[i] = STALE;
      count();
    },

    /** Draw a rectangle again now, as far as its cells are drawn already. A stale one is drawn too:
     *  paint has to show at once, and the cell is drawn over later. */
    patch(rect) {
      const x0 = Math.max(0, rect[0]);
      const y0 = Math.max(0, rect[1]);
      const x1 = Math.min(canvas.width, rect[2]);
      const y1 = Math.min(canvas.height, rect[3]);
      if (!view || x1 <= x0 || y1 <= y0) return 0;
      const parts = [];
      let mixed = false;
      for (let r = Math.floor(y0 / cell); r * cell < y1; r++) {
        for (let c = Math.floor(x0 / cell); c * cell < x1; c++) {
          const layers = levels[r * cols + c] === HAS_BASE ? BASE : ALL;
          parts.push([Math.max(x0, c * cell), Math.max(y0, r * cell), Math.min(x1, (c + 1) * cell),
            Math.min(y1, (r + 1) * cell), layers]);
          mixed = mixed || layers !== parts[0][4];
        }
      }
      if (!mixed) return renderer.drawRect(ctx, view, x0, y0, x1, y1, parts[0][4]);
      return parts.reduce((work, p) => work + renderer.drawRect(ctx, view, ...p), 0);
    },

    /**
     * Go on with the redraw.
     * @param {number} budget work, in pieces; the cell in hand is always finished
     * @param {number} [until] stop at this time too, as performance.now() tells it
     * @returns {number} the work done, 0 when nothing is left
     */
    step(budget, until = Infinity) {
      let work = 0;
      const enough = () => work >= budget || (work > 0 && performance.now() >= until);
      const pass = (from, wantNear, layers, to) => {
        for (const i of order) {
          if (enough()) return;
          if (levels[i] === from && isNear(i) === wantNear) work += Math.max(1, drawCell(i, layers, to));
        }
      };
      if (baseLeft > 0) {
        const detail = renderer.hasDetail(view);
        for (const i of order) {
          if (baseLeft === 0 || enough()) break;
          if (levels[i] !== STALE || !isNear(i)) continue;
          work += Math.max(1, drawCell(i, BASE, detail ? HAS_BASE : DONE));
          baseLeft--;
        }
      }
      if (baseLeft === 0 && openLeft > 0) {
        pass(HAS_BASE, true, DETAIL, DONE);
        pass(STALE, false, ALL, DONE);
        pass(HAS_BASE, false, DETAIL, DONE);
      }
      return work;
    },
  };
  return bitmap;
}
