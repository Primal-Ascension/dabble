/**
 * Paper confetti on one canvas laid over a host element.
 *
 * The canvas is as big as the screen, so it only exists while there is something to show:
 * it is made on first use and released two seconds after the last piece has gone.
 */

/** Most pieces alive at once, over all bursts and rain together. */
export const MAX_PARTICLES = 400;

const DEFAULT_COLORS = [
  '#ff4d8d', '#ffb703', '#ffe14d', '#2ee6a6', '#37b7ff', '#8b5cff', '#ff6b4a', '#ffffff',
];

const IDLE_RELEASE_MS = 2000;
const MAX_DPR = 2;
const MAX_CANVAS_SIDE = 4096;
/** Longest time step simulated in one frame, so a stall slows the pieces instead of teleporting them. */
const MAX_STEP_S = 0.05;

const GRAVITY = 640;
const TAU = Math.PI * 2;
const RECT = 0;
const DISC = 1;
const STREAMER = 2;

/** Drag per second for each kind. Fall speed settles near GRAVITY / drag. */
const DRAG = [2.7, 3.0, 3.5];

const STREAMER_POINTS = 25;
const STREAMER_TWIST = 0.48;

/** Rain aims for this many pieces on screen, leaving room under the cap for bursts. */
const RAIN_LIVE_MAX = 260;
const RAIN_PX_PER_PIECE = 3600;

const rand = (lo, hi) => lo + Math.random() * (hi - lo);

function makeParticle() {
  // Fractions, so engines give these fields a floating point slot from the start.
  return {
    kind: RECT,
    x: 0.5, y: 0.5, vx: 0.5, vy: 0.5,
    w: 0.5, h: 0.5,
    angle: 0.5, spin: 0.5,
    tumble: 0.5, tumbleRate: 0.5,
    swayPhase: 0.5, swayRate: 0.5, sway: 0.5,
    age: 0.5, life: 0.5,
    front: '', back: '', shine: '',
  };
}

function prefersReducedMotion() {
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/**
 * Create a confetti layer for an element.
 *
 * @param {HTMLElement} host Element to cover. If it is statically positioned it is made
 *   `relative` while the canvas exists.
 * @returns {{
 *   burst: (x: number, y: number, opts?: {colors?: string[], count?: number, power?: number}) => void,
 *   rain: (ms: number, opts?: {colors?: string[]}) => void,
 *   clear: () => void,
 *   destroy: () => void,
 *   readonly live: number
 * }} `burst` shoots an upward fan from (x, y) in host CSS px. `rain` lets paper fall across the
 *   width for `ms` (a new call replaces the running one, 0 stops it). `clear` removes every piece
 *   now. `destroy` also releases the canvas; later calls do nothing. `live` is the number of
 *   pieces alive.
 */
export function createConfetti(host) {
  let canvas = null;
  let ctx = null;
  let observer = null;
  let hostPosition = null;
  let width = 0;
  let height = 0;
  let scale = 1;

  let pool = null;
  let live = 0;

  let frame = 0;
  let lastTime = 0;
  let idleTimer = 0;
  let destroyed = false;

  let rainEnd = 0;
  let rainRate = 0;
  let rainDebt = 0;
  let rainLifeScale = 1;
  let rainShades = null;

  /** @type {Map<string, {front: string, back: string, shine: string} | null>} */
  const shadeCache = new Map();

  // ---------------------------------------------------------------- canvas

  function ensureCanvas() {
    clearTimeout(idleTimer);
    idleTimer = 0;
    if (canvas) return true;

    const el = document.createElement('canvas');
    const context = el.getContext('2d');
    // Safari returns null when its canvas memory is used up. Confetti is worth skipping then.
    if (!context) return false;

    canvas = el;
    ctx = context;
    canvas.className = 'confetti-layer';
    canvas.setAttribute('aria-hidden', 'true');
    canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;'
      + 'pointer-events:none;z-index:var(--z-confetti,60)';
    if (host !== document.body && getComputedStyle(host).position === 'static') {
      hostPosition = host.style.position;
      host.style.position = 'relative';
    }
    host.appendChild(canvas);
    resize();
    if (typeof ResizeObserver === 'function') {
      observer = new ResizeObserver(resize);
      observer.observe(canvas);
    }
    return true;
  }

  function resize() {
    if (!canvas) return;
    width = canvas.clientWidth;
    height = canvas.clientHeight;
    const longSide = Math.max(width, height, 1);
    scale = Math.min(window.devicePixelRatio || 1, MAX_DPR, MAX_CANVAS_SIDE / longSide);
    const w = Math.max(1, Math.round(width * scale));
    const h = Math.max(1, Math.round(height * scale));
    if (canvas.width === w && canvas.height === h) return;
    canvas.width = w;
    canvas.height = h;
    // Resizing wipes the canvas after this frame's drawing, which would show as a blink.
    if (live) draw();
  }

  function release() {
    clearTimeout(idleTimer);
    idleTimer = 0;
    if (observer) observer.disconnect();
    observer = null;
    if (!canvas) return;
    canvas.width = 0;
    canvas.height = 0;
    canvas.remove();
    canvas = null;
    ctx = null;
    if (hostPosition !== null) host.style.position = hostPosition;
    hostPosition = null;
  }

  // ---------------------------------------------------------------- colours

  /** The lit, plain and shaded side of a paper colour, or null if the string is not a colour. */
  function shadesOf(css) {
    if (shadeCache.has(css)) return shadeCache.get(css);
    if (shadeCache.size > 256) shadeCache.clear();
    // The canvas ignores a colour it cannot read, so only a valid one replaces both markers.
    ctx.fillStyle = '#000000';
    ctx.fillStyle = css;
    const first = ctx.fillStyle;
    ctx.fillStyle = '#ffffff';
    ctx.fillStyle = css;
    let shades = null;
    if (first === ctx.fillStyle) {
      const hex = /^#([0-9a-f]{6})$/i.exec(first);
      if (hex) {
        const n = parseInt(hex[1], 16);
        shades = { front: first, back: shadow(n), shine: lighten(n) };
      } else {
        shades = { front: first, back: first, shine: first };
      }
    }
    shadeCache.set(css, shades);
    return shades;
  }

  /** Green drops most, so a shaded yellow turns to gold rather than olive. */
  function shadow(rgb) {
    return css3((rgb >> 16 & 255) * 0.9, (rgb >> 8 & 255) * 0.77, (rgb & 255) * 0.86);
  }

  function lighten(rgb) {
    const up = (c) => c + (255 - c) * 0.34;
    return css3(up(rgb >> 16 & 255), up(rgb >> 8 & 255), up(rgb & 255));
  }

  function css3(r, g, b) {
    return `rgb(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)})`;
  }

  function shadeSet(colors) {
    const wanted = Array.isArray(colors) ? colors.map(shadesOf).filter(Boolean) : [];
    return wanted.length ? wanted : DEFAULT_COLORS.map(shadesOf);
  }

  // ---------------------------------------------------------------- particles

  /** A pool slot for a new piece. When full, the piece closest to its end gives way. */
  function takeSlot() {
    if (!pool) pool = Array.from({ length: MAX_PARTICLES }, makeParticle);
    if (live < MAX_PARTICLES) return pool[live++];
    let oldest = pool[0];
    let least = Infinity;
    for (let i = 0; i < live; i++) {
      const left = pool[i].life - pool[i].age;
      if (left < least) {
        least = left;
        oldest = pool[i];
      }
    }
    return oldest;
  }

  /** Everything about a piece except where it starts, how fast it goes and how long it lasts. */
  function dress(p, shades) {
    const roll = Math.random();
    const near = rand(0.8, 1.25);
    p.kind = roll < 0.62 ? RECT : roll < 0.86 ? DISC : STREAMER;
    if (p.kind === RECT) {
      p.w = rand(7.5, 11) * near;
      p.h = rand(11.5, 17) * near;
    } else if (p.kind === DISC) {
      p.w = p.h = rand(4.2, 6.2) * near;
    } else {
      p.w = rand(4, 6) * near;
      p.h = rand(40, 66) * near;
    }
    const s = shades[(Math.random() * shades.length) | 0];
    p.front = s.front;
    p.back = s.back;
    p.shine = s.shine;
    p.angle = rand(0, TAU);
    p.spin = rand(-1, 1) * (p.kind === STREAMER ? 0.9 : 4);
    p.tumble = rand(0, TAU);
    p.tumbleRate = rand(5, 11) * (Math.random() < 0.5 ? -1 : 1);
    p.swayPhase = rand(0, TAU);
    p.swayRate = rand(2, 4.2);
    p.sway = rand(18, 62);
    p.age = 0;
  }

  function burst(x, y, opts) {
    const { colors, count = 60, power = 1 } = opts || {};
    if (destroyed || !(count > 0) || !ensureCanvas()) return;
    const reduced = prefersReducedMotion();
    const shades = shadeSet(colors);
    const n = Math.min(MAX_PARTICLES, Math.ceil(reduced ? count / 3 : count));
    for (let i = 0; i < n; i++) {
      const p = takeSlot();
      dress(p, shades);
      // Two rolls crowd the fan towards the middle, where the fastest pieces go.
      const lean = Math.random() + Math.random() - 1;
      const direction = -Math.PI / 2 + lean * 1.4;
      const speed = power * rand(420, 1950) * (1 - 0.35 * Math.abs(lean));
      p.x = x + rand(-5, 5);
      p.y = y + rand(-5, 5);
      p.vx = Math.cos(direction) * speed;
      p.vy = Math.sin(direction) * speed;
      if (p.kind === STREAMER) p.angle = direction + Math.PI / 2 + rand(-0.4, 0.4);
      p.life = rand(1.9, 3.3) * (reduced ? 0.5 : 1);
    }
    start();
  }

  function rain(ms, opts) {
    if (destroyed) return;
    if (!(ms > 0)) {
      rainEnd = 0;
      return;
    }
    if (!ensureCanvas()) return;
    const reduced = prefersReducedMotion();
    rainShades = shadeSet(opts && opts.colors);
    rainLifeScale = reduced ? 0.5 : 1;
    const wanted = Math.min(RAIN_LIVE_MAX, Math.max(24, (width * height) / RAIN_PX_PER_PIECE));
    const fallSeconds = Math.max(1, (height * DRAG[RECT]) / GRAVITY);
    rainRate = (wanted / fallSeconds) * (reduced ? 1 / 3 : 1);
    rainDebt = 1;
    rainEnd = performance.now() + ms;
    start();
  }

  function dropRain(dt) {
    rainDebt += rainRate * dt;
    while (rainDebt >= 1) {
      rainDebt -= 1;
      if (live >= MAX_PARTICLES) continue;
      const p = takeSlot();
      dress(p, rainShades);
      const fallSpeed = GRAVITY / DRAG[p.kind];
      p.x = rand(-10, width + 10);
      p.y = rand(-70, -30);
      p.vx = rand(-30, 30);
      p.vy = fallSpeed * rand(0.7, 1.5);
      // Long enough to leave through the bottom; at half life the piece fades out on the way.
      p.life = (height / fallSpeed) * 1.25 * rainLifeScale + 0.6;
    }
  }

  // ---------------------------------------------------------------- frame

  function start() {
    if (frame) return;
    lastTime = 0;
    frame = requestAnimationFrame(step);
  }

  function step(time) {
    const dt = lastTime ? Math.min(MAX_STEP_S, Math.max(0, (time - lastTime) / 1000)) : 1 / 60;
    lastTime = time;
    const raining = time < rainEnd;
    if (raining) dropRain(dt);
    update(dt);
    draw();
    if (live || raining) {
      frame = requestAnimationFrame(step);
    } else {
      rest();
    }
  }

  function rest() {
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    clearTimeout(idleTimer);
    idleTimer = canvas ? setTimeout(release, IDLE_RELEASE_MS) : 0;
  }

  function update(dt) {
    const floor = height + 60;
    for (let i = live - 1; i >= 0; i--) {
      const p = pool[i];
      p.age += dt;
      if (p.age >= p.life || (p.y > floor && p.vy > 0)) {
        live--;
        pool[i] = pool[live];
        pool[live] = p;
        continue;
      }
      p.tumble += p.tumbleRate * dt;
      p.angle += p.spin * dt;
      p.swayPhase += p.swayRate * dt;
      // Paper lying flat catches more air than paper on edge. This is what makes it flutter.
      const flat = Math.abs(Math.cos(p.tumble));
      const drag = DRAG[p.kind] * (0.7 + 0.5 * flat);
      const keep = 1 / (1 + drag * dt);
      p.vx *= keep;
      p.vy = (p.vy + GRAVITY * dt) * keep;
      // Sway grows with age so a burst leaves the hand straight and only then starts to drift.
      const drift = Math.min(1, p.age * 1.4) * p.sway;
      p.x += (p.vx + Math.sin(p.swayPhase) * drift) * dt;
      p.y += p.vy * dt;
    }
  }

  function draw() {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    for (let i = 0; i < live; i++) {
      const p = pool[i];
      const fade = Math.min(1, (p.life - p.age) / Math.min(0.6, p.life * 0.4));
      const size = scale * Math.min(1, 0.35 + p.age * 8) * (0.55 + 0.45 * fade);
      const cos = Math.cos(p.angle) * size;
      const sin = Math.sin(p.angle) * size;
      ctx.globalAlpha = fade;
      if (p.kind === STREAMER) {
        ctx.setTransform(cos, sin, -sin, cos, p.x * scale, p.y * scale);
        drawStreamer(p);
        continue;
      }
      const face = Math.cos(p.tumble);
      // Never fully edge-on, or the piece would blink out for a frame.
      const squash = Math.max(0.12, Math.abs(face));
      ctx.setTransform(cos, sin, -sin * squash, cos * squash, p.x * scale, p.y * scale);
      ctx.fillStyle = face < 0 ? p.back : face > 0.82 ? p.shine : p.front;
      if (p.kind === RECT) {
        ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
      } else {
        ctx.beginPath();
        ctx.arc(0, 0, p.w, 0, TAU);
        ctx.fill();
      }
    }
  }

  /** A curled ribbon: a helix seen from the side, its far half in the shaded colour. */
  function drawStreamer(p) {
    ctx.lineWidth = 2.6;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = p.back;
    strokeHalf(p, false);
    ctx.strokeStyle = p.front;
    strokeHalf(p, true);
  }

  function strokeHalf(p, nearHalf) {
    const gap = p.h / (STREAMER_POINTS - 1);
    const turn = p.tumble * 0.8;
    let px = Math.sin(turn) * p.w;
    let py = -p.h / 2;
    let joined = false;
    ctx.beginPath();
    for (let i = 1; i < STREAMER_POINTS; i++) {
      const x = Math.sin(turn + i * STREAMER_TWIST) * p.w;
      const y = py + gap;
      if (Math.cos(turn + (i - 0.5) * STREAMER_TWIST) >= 0 === nearHalf) {
        if (!joined) ctx.moveTo(px, py);
        ctx.lineTo(x, y);
        joined = true;
      } else {
        joined = false;
      }
      px = x;
      py = y;
    }
    ctx.stroke();
  }

  // ---------------------------------------------------------------- end

  function clear() {
    live = 0;
    rainEnd = 0;
    if (!canvas) return;
    draw();
    rest();
  }

  function destroy() {
    destroyed = true;
    live = 0;
    rainEnd = 0;
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    release();
    pool = null;
  }

  return {
    burst,
    rain,
    clear,
    destroy,
    get live() { return live; },
  };
}
