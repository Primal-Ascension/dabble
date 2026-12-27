/**
 * Effects on top of the painting: paint that spreads from the finger, the shake of a wrong tap,
 * and rings round pieces. They never touch the bitmaps, which show the final state from the first
 * frame: a spread is the old look of the piece, on a small canvas of its own, melting away over it.
 */
import { HINT_RING_MS } from '../config.js';
import { context2d, createCanvas, releaseCanvas } from '../intake/image.js';

/** Smaller pieces (CSS px across) just change colour: there is nothing to see spreading. */
const MIN_SPREAD_PX = 12;
/** Spreads at once. In a fast swipe the oldest are cut short. */
const MAX_SPREADS = 14;
/** Largest canvas of one effect, in pixels; a larger piece gets a coarser one. */
const MAX_SPRITE_PIXELS = 700000;
const SHAKE_MS = 380;
const PULSE_MS = 1100;
const SVG = 'http://www.w3.org/2000/svg';

const easeOut = (t) => 1 - (1 - t) ** 3;
/** Asked afresh each time, like gestures.js does: WebKit updates an old query list late. */
export const reduceMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * @typedef {Object} EffectsHost
 * @property {HTMLElement} layer moves with the crisp bitmap; its px are that bitmap's CSS px
 * @property {HTMLElement} root covers the host
 * @property {(x: number, y: number) => {x: number, y: number}} toScreen world px to host CSS px
 * @property {() => number} getScale CSS px per world px
 * @property {(id: number) => {x: number, y: number, r: number}} place number position and radius, world px
 */

/**
 * @param {EffectsHost} host
 */
export function createEffects({ layer, root, toScreen, getScale, place }) {
  const spreads = [];
  const spare = []; // canvases to use again
  let shaking = null;
  let hint = null; // {id, until}
  let pulses = null; // {ids, start}

  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('aria-hidden', 'true');
  svg.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none;overflow:visible;display:none';
  const ring = (parent, color, width) => {
    const path = document.createElementNS(SVG, 'path');
    path.setAttribute('fill', 'none');
    path.setAttribute('stroke', color);
    path.setAttribute('stroke-width', width);
    parent.append(path);
    return path;
  };
  const ringPair = () => {
    const group = document.createElementNS(SVG, 'g');
    svg.append(group);
    return { group, paths: [ring(group, 'rgba(13,18,32,0.85)', 7), ring(group, '#ffffff', 3.5)] };
  };
  const hintRing = ringPair();
  const pulseRing = ringPair();
  root.append(svg);

  function circle(id, radius) {
    const { x, y } = place(id);
    const p = toScreen(x, y);
    const [l, r, cy, rr] = [p.x - radius, p.x + radius, p.y, radius].map((v) => v.toFixed(1));
    return `M${l} ${cy}A${rr} ${rr} 0 1 1 ${r} ${cy}A${rr} ${rr} 0 1 1 ${l} ${cy}`;
  }

  /**
   * A small canvas over a rectangle of the crisp bitmap, with one unpainted piece drawn on it.
   * @param {number[]} rect x0, y0, x1, y1 in bitmap px
   * @param {import('./renderer.js').View} view of the bitmap
   */
  function sprite(rect, view, draw) {
    const w = rect[2] - rect[0];
    const h = rect[3] - rect[1];
    const k = Math.min(1, Math.sqrt(MAX_SPRITE_PIXELS / (w * h)));
    const canvas = spare.pop() || createCanvas(1, 1);
    canvas.width = Math.max(1, Math.round(w * k));
    canvas.height = Math.max(1, Math.round(h * k));
    const { dpr } = view;
    canvas.style.cssText = `position:absolute;left:${rect[0] / dpr}px;top:${rect[1] / dpr}px;`
      + `width:${w / dpr}px;height:${h / dpr}px;pointer-events:none`;
    const ctx = context2d(canvas);
    draw(ctx, {
      sx: view.sx * k, sy: view.sy * k, ox: (view.ox - rect[0]) * k, oy: (view.oy - rect[1]) * k, dpr: dpr * k,
    });
    layer.append(canvas);
    return { canvas, ctx, k: k * dpr };
  }

  function retire(canvas) {
    canvas.remove();
    canvas.getAnimations?.().forEach((a) => a.cancel());
    if (spare.length < 6) {
      canvas.width = canvas.height = 1;
      spare.push(canvas);
    } else {
      releaseCanvas(canvas);
    }
  }

  /** The edge of the wet paint: round, but not a circle. */
  function blob(ctx, x, y, r, turn) {
    ctx.beginPath();
    for (let i = 0; i <= 36; i++) {
      const a = (i / 36) * 2 * Math.PI;
      const rr = r * (1 + 0.07 * Math.sin(3 * a + turn) + 0.045 * Math.sin(5 * a - 2 * turn));
      ctx.lineTo(x + rr * Math.cos(a), y + rr * Math.sin(a));
    }
    ctx.closePath();
  }

  function stepSpread(s, now) {
    const t = Math.min(1, Math.max(0, now - s.start) / s.ms);
    if (t >= 1) return false;
    const r = s.from + (s.to - s.from) * easeOut(t);
    // A bright wet edge runs ahead of the paint and is swallowed by it in the next frame.
    s.ctx.globalCompositeOperation = 'source-atop';
    s.ctx.fillStyle = s.edge;
    blob(s.ctx, s.x, s.y, r + s.wet * (1 - t), s.turn);
    s.ctx.fill();
    s.ctx.globalCompositeOperation = 'destination-out';
    s.ctx.fillStyle = '#000';
    blob(s.ctx, s.x, s.y, r, s.turn);
    s.ctx.fill();
    return true;
  }

  const effects = {
    /** Spreads or a shake are running. Rings do not count: a hint may stay for seconds. */
    get moving() { return spreads.length > 0 || shaking !== null; },
    /** Something here needs the next frame. */
    get active() { return effects.moving || hint !== null || pulses !== null; },
    get hinted() { return hint ? hint.id : -1; },

    /**
     * Let paint spread over a piece that is painted already.
     * @param {Object} o
     * @param {number[]} o.rect the piece's rectangle in the bitmap
     * @param {import('./renderer.js').View} o.view
     * @param {(ctx: CanvasRenderingContext2D, view: import('./renderer.js').View) => void} o.draw draws its old look
     * @param {number} o.x where the paint starts, in bitmap px
     * @param {number} o.y
     * @param {string} o.edge colour of the wet edge
     */
    spread({ rect, view, draw, x, y, edge }) {
      const across = Math.min(rect[2] - rect[0], rect[3] - rect[1]) / view.dpr;
      if (reduceMotion() || across < MIN_SPREAD_PX) return;
      while (spreads.length >= MAX_SPREADS) retire(spreads.shift().canvas);
      const s = sprite(rect, view, draw);
      const far = Math.hypot(Math.max(x - rect[0], rect[2] - x), Math.max(y - rect[1], rect[3] - y)) / view.dpr;
      Object.assign(s, {
        x: ((x - rect[0]) / view.dpr) * s.k,
        y: ((y - rect[1]) / view.dpr) * s.k,
        from: Math.min(9, far * 0.3) * s.k, // paint shows in the very first frame
        to: far * 1.13 * s.k,
        wet: Math.min(9, 2 + far * 0.12) * s.k,
        edge,
        turn: (x * 7 + y * 3) % 6.283,
        start: performance.now(),
        ms: Math.min(520, 190 + far * 1.5),
      });
      stepSpread(s, s.start);
      spreads.push(s);
    },

    /** The piece lifts and shakes its head once. With reduced motion it only fades in and out. */
    shake(rect, view, draw) {
      if (shaking) retire(shaking.canvas);
      const s = sprite(rect, view, draw);
      s.start = performance.now();
      const at = (x, z) => `translateX(${x}px) scale(${z})`;
      if (!reduceMotion()) {
        s.canvas.style.filter = 'drop-shadow(0 3px 5px rgba(13,18,32,0.45))';
        s.canvas.animate({
          transform: [at(0, 1), at(-5, 1.07), at(5, 1.07), at(-4, 1.06), at(3, 1.04), at(0, 1)],
        }, { duration: SHAKE_MS, easing: 'ease-in-out' });
      } else {
        s.canvas.style.filter = 'brightness(0.82)';
        s.canvas.animate({ opacity: [0, 1, 0] }, { duration: SHAKE_MS, fill: 'forwards' });
      }
      shaking = s;
    },

    /** Ring one piece until it is painted, or for HINT_RING_MS. -1 takes the ring away. */
    hint(id) {
      hint = id >= 0 ? { id, start: performance.now() } : null;
      if (!hint) hintRing.group.style.display = 'none';
    },

    /** Ring pieces once. @param {number[]} ids */
    pulse(ids) {
      pulses = ids.length > 0 ? { ids, start: performance.now() } : null;
    },

    /** The crisp bitmap now shows another part: keep the effects on their pieces, or end them. */
    rebase(dx, dy, sameScale) {
      if (!sameScale) {
        effects.finish();
        return;
      }
      for (const s of shaking ? [...spreads, shaking] : spreads) {
        s.canvas.style.left = `${parseFloat(s.canvas.style.left) + dx}px`;
        s.canvas.style.top = `${parseFloat(s.canvas.style.top) + dy}px`;
      }
    },

    /** One frame. */
    tick(now) {
      for (let i = spreads.length - 1; i >= 0; i--) {
        if (!stepSpread(spreads[i], now)) retire(spreads.splice(i, 1)[0].canvas);
      }
      if (shaking && now - shaking.start >= SHAKE_MS) {
        retire(shaking.canvas);
        shaking = null;
      }
      if (hint && now - hint.start >= HINT_RING_MS) effects.hint(-1);
      if (pulses && now - pulses.start >= PULSE_MS) {
        pulses = null;
        pulseRing.group.style.display = 'none';
      }
      svg.style.display = hint || pulses ? '' : 'none';
      const still = (hint || pulses) && reduceMotion();
      if (hint) {
        const beat = still ? 0 : Math.abs(Math.sin((now - hint.start) / 420));
        const d = circle(hint.id, Math.max(20, place(hint.id).r * getScale() + 12) + 7 * beat);
        hintRing.group.style.display = '';
        for (const path of hintRing.paths) path.setAttribute('d', d);
      }
      if (pulses) {
        const t = Math.max(0, now - pulses.start) / PULSE_MS;
        const grow = still ? 0 : 26 * (1 - easeOut(Math.min(1, t * 1.6)));
        const d = pulses.ids.map((id) => circle(id, Math.max(9, place(id).r * getScale() + 4) + grow)).join('');
        pulseRing.group.style.display = '';
        pulseRing.group.style.opacity = String(Math.min(1, t * 6, (1 - t) * 3));
        for (const path of pulseRing.paths) path.setAttribute('d', d);
      }
    },

    /** End spreads and the shake now. */
    finish() {
      for (const s of spreads.splice(0)) retire(s.canvas);
      if (shaking) retire(shaking.canvas);
      shaking = null;
    },

    destroy() {
      effects.finish();
      hint = pulses = null;
      for (const canvas of spare.splice(0)) releaseCanvas(canvas);
      svg.remove();
    },
  };
  return effects;
}
