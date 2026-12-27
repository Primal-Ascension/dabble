/**
 * "Scarlet Macaw": an original sample picture drawn entirely in code.
 *
 * Everything is laid out in a 1800x1350 reference space and scaled to fit.
 * Shapes are built from many overlapping flat and translucent strokes rather
 * than blurs, because the segmenter turns crisp tonal steps into good pieces.
 */

const W = 1800;
const H = 1350;
const TAU = Math.PI * 2;

// ---------------------------------------------------------------- helpers

/** Small seeded generator (mulberry32), so every draw is identical. */
function seeded(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const shades = (...list) => list.map(rgb);
const css = (c, a = 1) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${a})`;
const lerp = (a, b, t) => a + (b - a) * t;
const clamp = (v, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v));
const mix = (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];

/** Colour at t (0 dark .. 1 light) along a list of shades. */
function ramp(list, t) {
  const p = clamp(t) * (list.length - 1);
  const i = Math.min(list.length - 2, Math.floor(p));
  return mix(list[i], list[i + 1], p - i);
}

/** Catmull-Rom spline through the points, flattened. */
function spline(pts, closed = true, steps = 10) {
  const n = pts.length;
  const at = (i) => (closed ? pts[(i + n) % n] : pts[clamp(i, 0, n - 1)]);
  const out = [];
  for (let i = 0; i < (closed ? n : n - 1); i++) {
    const [a, b, c, d] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
    for (let k = 0; k < steps; k++) {
      const t = k / steps;
      const f = (j) => 0.5 * (2 * b[j] + (c[j] - a[j]) * t
        + (2 * a[j] - 5 * b[j] + 4 * c[j] - d[j]) * t * t
        + (3 * b[j] - a[j] - 3 * c[j] + d[j]) * t * t * t);
      out.push([f(0), f(1)]);
    }
  }
  if (!closed) out.push(pts[n - 1]);
  return out;
}

function trace(ctx, pts, close = true) {
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
  if (close) ctx.closePath();
}

function fill(ctx, style) {
  ctx.fillStyle = style;
  ctx.fill();
}

function fillPoly(ctx, pts, style) {
  trace(ctx, pts);
  fill(ctx, style);
}

function oval(ctx, x, y, rx, ry, turn, style) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, turn, 0, TAU);
  fill(ctx, style);
}

const dot = (ctx, x, y, r, style) => oval(ctx, x, y, r, r, 0, style);

function strokeLine(ctx, pts, style, width) {
  trace(ctx, pts, false);
  ctx.strokeStyle = style;
  ctx.lineWidth = width;
  ctx.stroke();
}

function inside(pts, x, y) {
  let hit = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i];
    const [xj, yj] = pts[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) hit = !hit;
  }
  return hit;
}

/** Radial glow (or shadow) that fades to nothing. */
function glow(ctx, x, y, r, color, alpha) {
  const g = ctx.createRadialGradient(x, y, 0, x, y, r);
  g.addColorStop(0, css(color, alpha));
  g.addColorStop(0.5, css(color, alpha * 0.45));
  g.addColorStop(1, css(color, 0));
  ctx.fillStyle = g;
  ctx.fillRect(x - r, y - r, r * 2, r * 2);
}

const quad = (a, c, b, t) => {
  const u = 1 - t;
  return [u * u * a[0] + 2 * u * t * c[0] + t * t * b[0], u * u * a[1] + 2 * u * t * c[1] + t * t * b[1]];
};
const quadDir = (a, c, b, t) => {
  const x = lerp(c[0] - a[0], b[0] - c[0], t);
  const y = lerp(c[1] - a[1], b[1] - c[1], t);
  const l = Math.hypot(x, y) || 1;
  return [x / l, y / l];
};

// ---------------------------------------------------------------- palettes

const GREEN = shades('#04211f', '#0a3a30', '#12573b', '#2a7d3f', '#58a83f', '#9ccf4c', '#dcee86');
const TEAL = shades('#052428', '#0a3d43', '#125a5c', '#1f7f76', '#46a68e', '#8fd0ac', '#d3efcb');
const LIME = shades('#123d1e', '#2b661f', '#558f22', '#8dbb2c', '#c3dc4b', '#eef38f', '#fcfbd0');
const RED = shades('#3d0615', '#7a0b1c', '#b01220', '#d81f22', '#f03c2b', '#fb6a3f', '#ffa368');
const GOLD = shades('#8a3d08', '#c96a0c', '#f09a12', '#fcc21f', '#ffde4a', '#fff19a');
const BLUE = shades('#07153f', '#0c2a74', '#1346a8', '#1f6fd0', '#3f9fe6', '#86cdf2');
const JADE = shades('#06302f', '#0b5547', '#168060', '#3aa968', '#86cc66', '#d3e573');
const PINK = shades('#5a0b45', '#94145f', '#cf2a80', '#ee559b', '#fb8fba', '#ffc9da', '#fff0f0');
const PEACH = shades('#a63c14', '#dd6420', '#f98f35', '#ffb85c', '#ffd98f', '#fff1c9');
const CREAM = shades('#8d7078', '#bda3a2', '#dfcabd', '#f4e7d6', '#fffaf0');
const BARK = shades('#1d1220', '#3b2428', '#5f3c31', '#8a5d42', '#b98a5e', '#e2bd8a');
const HORN = shades('#4a3432', '#8d6a55', '#c9a883', '#ecd7b2', '#fbf1da', '#fffdf4');
const INK = shades('#0c0a14', '#1b1a28', '#333449', '#5a6078', '#949db3', '#d5dbe6');

// ---------------------------------------------------------------- foliage

const PROFILE = {
  lance: (t) => Math.sin(Math.PI * Math.pow(t, 0.78)) ** 0.85,
  blade: (t) => Math.pow(clamp(t * 5), 0.6) * Math.pow(1 - Math.pow(t, 3), 0.8),
};

/** One leaf built from vein-to-vein cells mapped onto a curved midrib. */
function leaf(ctx, rand, o) {
  const { a, c, b, w, tones, veins = 9, sweep = 0.55, tone = 0.45, ridge = 0.1, flip = 1 } = o;
  const prof = PROFILE[o.shape || 'lance'];
  const at = (t, s) => {
    const p = quad(a, c, b, t);
    const d = quadDir(a, c, b, t);
    const r = w * prof(clamp(t));
    const m = Math.abs(s) * r;
    return [p[0] - d[1] * s * r + d[0] * sweep * m, p[1] + d[0] * s * r + d[1] * sweep * m];
  };
  // `at` is linear in s, so only the outer edge of a cell needs extra points.
  const cell = (i, side, u0, u1, s0, s1) => {
    const pts = [at((i + u0) / veins, side * s0)];
    for (let k = 0; k <= 4; k++) pts.push(at((i + lerp(u0, u1, k / 4)) / veins, side * s1));
    pts.push(at((i + u1) / veins, side * s0));
    return pts;
  };

  // A soft shadow under the leaf lifts it off whatever is behind.
  if (o.shadow) {
    ctx.save();
    ctx.translate(o.shadow * 0.6, o.shadow);
    ctx.beginPath();
    for (const side of [1, -1]) {
      for (let i = 0; i < veins; i++) {
        const pts = cell(i, side, -0.02, 1.02, 0, 1);
        pts.forEach((p, k) => (k ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])));
        ctx.closePath();
      }
    }
    fill(ctx, css(tones[0], 0.42));
    ctx.restore();
  }

  for (const side of [1, -1]) {
    const lit = side * flip > 0 ? 0.13 : -0.1;
    for (let i = 0; i < veins; i++) {
      const along = i / veins;
      const base = tone + lit + Math.sin(along * 3.1 + 0.3) * 0.1 - 0.05 + (rand() - 0.5) * 0.08;
      fillPoly(ctx, cell(i, side, -0.03, 1.03, 0, 1), css(ramp(tones, base)));
      // The blade buckles between veins: one flank catches light, one falls dark.
      fillPoly(ctx, cell(i, side, 0.52, 0.98, 0.06, 0.97), css(ramp(tones, base - ridge)));
      fillPoly(ctx, cell(i, side, 0.12, 0.42, 0.2, 0.93), css(ramp(tones, base + ridge)));
      if (w > 70) {
        fillPoly(ctx, cell(i, side, 0.18, 0.32, 0.45, 0.85), css(ramp(tones, base + ridge * 2.1), 0.8));
        fillPoly(ctx, cell(i, side, 0.6, 0.98, 0, 0.3), css(ramp(tones, base - ridge * 2), 0.7));
      }
    }
  }
  ctx.lineCap = 'round';
  const veinTone = css(ramp(tones, tone + 0.36), 0.85);
  for (const side of [1, -1]) {
    for (let i = 1; i < veins; i++) {
      strokeLine(ctx, [at(i / veins, 0), at(i / veins, side * 0.94)], veinTone, Math.max(1, w * 0.014));
    }
  }
  const rib = [];
  for (let k = 0; k <= 16; k++) rib.push(quad(a, c, b, k / 16));
  strokeLine(ctx, rib, css(ramp(tones, tone - 0.25), 0.8), Math.max(2, w * 0.06));
  strokeLine(ctx, rib, css(ramp(tones, tone + 0.42)), Math.max(1.4, w * 0.032));
}

/** Monstera: a heart of curved fingers with gaps between them and a few holes. */
function monstera(ctx, rand, { x, y, r, ang, tones, tone }) {
  const reach = [0.6, 0.8, 0.88, 0.84, 0.72, 0.54, 0.36];
  const fingers = [];
  reach.forEach((len, i) => {
    const k = i / (reach.length - 1);
    for (const side of [1, -1]) {
      const root = [lerp(0.0, 0.86, k ** 1.1) * r, 0];
      const dir = (th, l) => [root[0] + Math.cos(th) * l * r, root[1] + Math.sin(th) * l * r * side];
      const th = lerp(2.5, 0.2, k ** 0.8);
      fingers.push({ side, root, c: dir(th + 0.16, len * 0.55), b: dir(th - 0.2, len), half: r * lerp(0.15, 0.095, k) });
    }
  });
  const strip = (f, e0, e1, t0, t1) => {
    const [out, ret] = [[], []];
    for (let i = 0; i <= 10; i++) {
      const t = lerp(t0, t1, i / 10);
      const p = quad(f.root, f.c, f.b, t);
      const d = quadDir(f.root, f.c, f.b, t);
      const w = f.half * (0.35 + 0.72 * Math.sin(Math.min(t * 1.9, Math.PI / 2))) * Math.sqrt(1 - clamp((t - 0.66) / 0.34) ** 2.4);
      out.push([p[0] - d[1] * w * e0, p[1] + d[0] * w * e0]);
      ret.push([p[0] - d[1] * w * e1, p[1] + d[0] * w * e1]);
    }
    return out.concat(ret.reverse());
  };
  const heart = spline(fingers.filter((f) => f.side > 0).map((f) => quad(f.root, f.c, f.b, 0.56))
    .concat(fingers.filter((f) => f.side < 0).reverse().map((f) => quad(f.root, f.c, f.b, 0.56))), true, 6);
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(ang);
  ctx.save();
  ctx.translate(26, 14);
  fillPoly(ctx, heart, css(tones[0], 0.45));
  for (const f of fingers) fillPoly(ctx, strip(f, -1, 1, 0.4, 1), css(tones[0], 0.45));
  ctx.restore();
  fillPoly(ctx, heart, css(ramp(tones, tone - 0.18)));
  for (const f of fingers) {
    // Light rakes across the leaf, so one half is sunlit and the other cool.
    const base = tone + (f.side < 0 ? 0.13 : -0.1) + (rand() - 0.5) * 0.08;
    const up = f.side < 0 ? 1 : -1;
    fillPoly(ctx, strip(f, -1, 1, 0, 1), css(ramp(tones, base)));
    fillPoly(ctx, strip(f, 0, -up, 0, 1), css(ramp(tones, base - 0.11)));
    fillPoly(ctx, strip(f, up * 0.25, up * 0.72, 0.3, 0.92), css(ramp(tones, base + 0.1)));
    fillPoly(ctx, strip(f, up * 0.4, up * 0.62, 0.5, 0.84), css(ramp(tones, base + 0.22)));
    fillPoly(ctx, strip(f, -up * 0.45, -up * 0.8, 0.42, 0.88), css(ramp(tones, base - 0.2)));
    for (let k = 2; k < 7; k++) {
      const p = quad(f.root, f.c, f.b, k / 8);
      for (const e of [0.8, -0.8]) {
        const q = strip(f, e, e, k / 8 + 0.1, k / 8 + 0.1)[0];
        strokeLine(ctx, [p, q], css(ramp(tones, base + 0.2), 0.55), 2.2);
      }
    }
    strokeLine(ctx, [0, 0.2, 0.4, 0.6, 0.8, 0.95].map((t) => quad(f.root, f.c, f.b, t)), css(ramp(tones, tone + 0.34)), 4.5);
  }
  for (const f of fingers.slice(2, 10)) {
    const p = quad(f.root, f.c, f.b, 0.36);
    const d = quadDir(f.root, f.c, f.b, 0.36);
    const n = f.half * 0.86;
    oval(ctx, p[0] + d[1] * n * f.side, p[1] - d[0] * n * f.side, r * 0.062, r * 0.02, Math.atan2(d[1], d[0]), css(TEAL[1]));
  }
  strokeLine(ctx, [[-r * 0.75, -40], [0, 0], [r * 1.0, 0]], css(ramp(tones, tone + 0.42)), 10);
  strokeLine(ctx, [[-r * 0.75, -36], [0, 4], [r * 1.0, 3]], css(ramp(tones, tone)), 3.5);
  ctx.restore();
}

/** Palm frond: a curved rib with two-tone blades on both sides. */
function frond(ctx, rand, { a, c, b, len, n = 26, tones, tone = 0.4, droop = 0.25 }) {
  for (let i = 0; i < n; i++) {
    const t = 0.06 + (0.94 * i) / n;
    const p = quad(a, c, b, t);
    const d = quadDir(a, c, b, t);
    const l = len * Math.sin(Math.PI * (0.16 + t * 0.8)) ** 0.7 * lerp(0.88, 1.1, rand());
    for (const side of [1, -1]) {
      const lean = lerp(0.55, 1.3, t);
      const dx = d[0] * lean - d[1] * side;
      const dy = d[1] * lean + d[0] * side;
      const k = l / Math.hypot(dx, dy);
      const tip = [p[0] + dx * k, p[1] + dy * k + l * droop];
      const mid = [p[0] + dx * k * 0.55, p[1] + dy * k * 0.5];
      const th = l * 0.075 + 3;
      const nx = (-dy * k * th) / l;
      const ny = (dx * k * th) / l;
      const tn = tone + (side > 0 ? 0.08 : -0.06) + (rand() - 0.5) * 0.16;
      for (const [sgn, dt] of [[1, 0], [-1, 0.14]]) {
        ctx.beginPath();
        ctx.moveTo(p[0], p[1]);
        ctx.quadraticCurveTo(mid[0] + nx * sgn * 2, mid[1] + ny * sgn * 2, tip[0], tip[1]);
        ctx.quadraticCurveTo(mid[0], mid[1], p[0], p[1]);
        fill(ctx, css(ramp(tones, tn + dt)));
      }
    }
  }
  const rib = [];
  for (let k = 0; k <= 14; k++) rib.push(quad(a, c, b, k / 14));
  strokeLine(ctx, rib, css(ramp(tones, tone + 0.3)), 5);
}

// ---------------------------------------------------------------- flowers

/** Hibiscus: five ruffled, overlapping petals and a long stamen column. */
function hibiscus(ctx, rand, { x, y, r, rot, tones, squash = 0.86, tilt = 0, column = -0.6 }) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(tilt);
  ctx.scale(1, squash);
  for (let i = 0; i < 5; i++) {
    const ang = rot + (i * TAU) / 5;
    const wob = [rand(), rand(), rand()].map((v) => v * TAU);
    const edge = (u, k = 1) => {
      const v = u * 2 - 1;
      const reach = r * k * (Math.pow(1 - Math.abs(v) ** 2.6, 0.42) * 0.98 + 0.03 * Math.sin(u * 21 + wob[0]) + 0.02 * Math.sin(u * 37 + wob[1]));
      const th = ang + v * 0.74;
      return [Math.cos(th) * reach, Math.sin(th) * reach];
    };
    const petal = (k) => {
      const pts = [[0, 0]];
      for (let s = 0; s <= 30; s++) pts.push(edge(s / 30, k));
      return pts;
    };
    // Light comes from the upper right, so petals facing it are paler.
    const lit = 0.54 + 0.15 * Math.cos(ang + 0.9);
    ctx.save();
    ctx.translate(-r * 0.02, r * 0.035);
    fillPoly(ctx, petal(1.02), css(tones[0], 0.4));
    ctx.restore();
    fillPoly(ctx, petal(1), css(ramp(tones, lit + 0.2)));
    fillPoly(ctx, petal(0.93), css(ramp(tones, lit + 0.08)));
    // Folds run from the throat to the rim.
    for (let f = 0; f < 9; f++) {
      const u = 0.1 + f * 0.1;
      const q = edge(u, 0.9 - 0.1 * rand());
      const q2 = edge(u + 0.055, 0.86);
      const up = f % 2 === 0;
      ctx.beginPath();
      ctx.moveTo(q[0] * 0.2, q[1] * 0.2);
      ctx.quadraticCurveTo(q[0] * 0.7, q[1] * 0.7, q[0], q[1]);
      ctx.lineTo(q2[0], q2[1]);
      ctx.quadraticCurveTo(q2[0] * 0.6, q2[1] * 0.6, q[0] * 0.2, q[1] * 0.2);
      fill(ctx, css(ramp(tones, lit + (up ? 0.2 : -0.12)), 0.75));
    }
    for (let f = 0; f < 6; f++) {
      const q = edge(0.16 + f * 0.135, 0.8);
      strokeLine(ctx, [[q[0] * 0.2, q[1] * 0.2], q], css(ramp(tones, lit - 0.22), 0.6), r * 0.012);
    }
    for (const [k, dt, al] of [[0.52, -0.16, 0.55], [0.38, -0.3, 0.75], [0.24, -0.45, 0.95]]) {
      fillPoly(ctx, petal(k), css(ramp(tones, lit + dt), al));
    }
  }
  const cx = Math.cos(column);
  const cy = Math.sin(column);
  const col = spline([[0, 0], [cx * r * 0.4 - cy * r * 0.06, cy * r * 0.4 + cx * r * 0.06], [cx * r * 0.86, cy * r * 0.86]], false);
  strokeLine(ctx, col, css(tones[1]), r * 0.095);
  strokeLine(ctx, col, css(PEACH[4]), r * 0.055);
  for (let i = 0; i < 34; i++) {
    const t = lerp(0.42, 1, i / 34);
    const p = col[Math.min(col.length - 1, Math.floor(t * col.length))];
    const an = rand() * TAU;
    const d = r * lerp(0.05, 0.12, rand());
    dot(ctx, p[0] + Math.cos(an) * d, p[1] + Math.sin(an) * d, r * 0.026, css(ramp(GOLD, 0.35 + rand() * 0.65)));
  }
  ctx.restore();
}

/** Plumeria: five pinwheel petals, cream with a golden heart. */
function plumeria(ctx, { x, y, r, rot, squash = 0.9, tint = 0 }) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(1, squash);
  for (let i = 0; i < 5; i++) {
    ctx.save();
    ctx.rotate(rot + (i * TAU) / 5);
    const lit = 0.82 + 0.16 * Math.cos(rot + (i * TAU) / 5 + 0.9) - tint;
    const petal = (k, dx = 0) => {
      ctx.beginPath();
      ctx.moveTo(dx, 0);
      ctx.bezierCurveTo(r * 0.3 * k, -r * 0.5 * k, r * 0.95 * k, -r * 0.5 * k, r * k, -r * 0.05 * k);
      ctx.bezierCurveTo(r * 0.98 * k, r * 0.24 * k, r * 0.4 * k, r * 0.26 * k, dx, 0);
    };
    ctx.translate(-r * 0.02, r * 0.04);
    petal(1.03);
    fill(ctx, css(GREEN[0], 0.4));
    ctx.translate(r * 0.02, -r * 0.04);
    petal(1);
    fill(ctx, css(mix(ramp(CREAM, lit), PINK[4], 0.42)));
    petal(0.92);
    fill(ctx, css(ramp(CREAM, lit)));
    petal(0.68);
    fill(ctx, css(mix(ramp(CREAM, lit), GOLD[5], 0.65)));
    petal(0.47);
    fill(ctx, css(GOLD[4]));
    petal(0.28);
    fill(ctx, css(GOLD[2]));
    strokeLine(ctx, [[r * 0.2, r * 0.03], [r * 0.6, r * 0.13], [r * 0.92, r * 0.05]], css(CREAM[1], 0.75), r * 0.03);
    ctx.restore();
  }
  ctx.restore();
}

/** Hanging heliconia: a zigzag stem of boat-shaped bracts. */
function heliconia(ctx, { x, y, s, n = 6, lean = 0 }) {
  const step = 82 * s;
  const px = (i) => x + lean * i + (i % 2 ? 12 : -12) * s;
  strokeLine(ctx, spline([[x - lean * 2, y - 220 * s], [px(0), y], [px(2), y + step * 2], [px(n), y + step * n]], false), css(RED[2]), 15 * s);
  for (let i = n - 1; i >= 0; i--) {
    const side = i % 2 ? 1 : -1;
    const k = s * lerp(1.12, 0.62, i / n);
    ctx.save();
    ctx.translate(px(i), y + step * i);
    ctx.scale(side * k, k);
    const boat = (d) => {
      ctx.beginPath();
      ctx.moveTo(-14, -34 + d);
      ctx.bezierCurveTo(50, -30 + d, 120, 20, 196, 92 - d * 0.4);
      ctx.bezierCurveTo(110, 96 - d, 10, 78 - d, -14, 40 - d);
      ctx.closePath();
    };
    const layers = [[-5, RED[1]], [0, RED[4]], [13, PEACH[2]], [24, GOLD[3]]];
    for (const [d, col] of layers) {
      boat(d);
      fill(ctx, css(col));
    }
    strokeLine(ctx, spline([[-10, -26], [60, 2], [120, 44], [184, 88]], false, 6), css(LIME[4]), 7);
    strokeLine(ctx, spline([[0, 26], [60, 54], [130, 78]], false, 6), css(RED[2], 0.8), 6);
    ctx.restore();
  }
}

// ---------------------------------------------------------------- scenery

function backdrop(ctx, rand) {
  const g = ctx.createLinearGradient(1500, 0, 300, H);
  g.addColorStop(0, css(LIME[4]));
  g.addColorStop(0.28, css(GREEN[4]));
  g.addColorStop(0.55, css(TEAL[3]));
  g.addColorStop(1, css(TEAL[0]));
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
  glow(ctx, 1240, 120, 620, LIME[6], 0.95);
  glow(ctx, 480, 180, 460, LIME[4], 0.6);

  // Far foliage: loose translucent dabs that pick up the light behind them.
  for (let i = 0; i < 230; i++) {
    const x = rand() * W;
    const y = rand() * H;
    const lightHere = clamp(1.05 - Math.hypot(x - 1180, (y - 80) * 1.15) / 1050);
    const l = lerp(50, 150, rand());
    const an = -0.9 + rand() * 1.8 + (x < 900 ? 0.6 : 2.2);
    const tones = rand() < 0.5 ? TEAL : GREEN;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(an);
    for (const [k, dt] of [[1, 0], [0.55, 0.12]]) {
      ctx.beginPath();
      ctx.moveTo(-l, 0);
      ctx.quadraticCurveTo(0, -l * 0.55 * k, l, 0);
      ctx.quadraticCurveTo(0, l * 0.42 * k, -l, 0);
      fill(ctx, css(ramp(tones, lightHere * 0.75 + dt + (rand() - 0.5) * 0.24), 0.5));
    }
    ctx.restore();
  }
  // Sun shafts, slanting down from the bright corner.
  for (let i = 0; i < 7; i++) {
    const x = 1120 + i * 75 + rand() * 40;
    const k = 60 + rand() * 60;
    fillPoly(ctx, [[x, -20], [x + k * 0.6, -20], [x - 620 + k * 2 + i * 60, 1100], [x - 760 + i * 60, 1100]], css(LIME[5], 0.1));
  }
  // Out-of-focus sunlight through the canopy.
  for (let i = 0; i < 80; i++) {
    const x = rand() * W;
    const y = rand() * 760 * (0.4 + rand() * 0.6);
    const r = lerp(12, 58, rand() ** 1.8);
    const col = rand() < 0.75 ? ramp(LIME, 0.55 + rand() * 0.4) : GOLD[4];
    dot(ctx, x, y, r, css(col, 0.28 + rand() * 0.2));
    dot(ctx, x + r * 0.12, y - r * 0.12, r * 0.62, css(LIME[6], 0.24));
  }
}

function jungle(ctx, rand) {
  frond(ctx, rand, { a: [-60, 760], c: [180, 420], b: [640, 330], len: 250, n: 24, tones: TEAL, tone: 0.3 });
  frond(ctx, rand, { a: [1860, 700], c: [1640, 420], b: [1330, 380], len: 240, n: 22, tones: TEAL, tone: 0.42 });
  frond(ctx, rand, { a: [700, -80], c: [560, 60], b: [420, 330], len: 210, n: 20, tones: GREEN, tone: 0.55 });
  leaf(ctx, rand, { a: [1900, 420], c: [1640, 520], b: [1370, 800], w: 150, tones: GREEN, veins: 15, tone: 0.42, shape: 'blade', shadow: 18 });
  leaf(ctx, rand, { a: [1330, 1420], c: [1390, 1000], b: [1560, 640], w: 150, tones: TEAL, veins: 16, tone: 0.32, shape: 'blade', shadow: 18, flip: -1 });
  leaf(ctx, rand, { a: [-80, 1120], c: [150, 860], b: [560, 700], w: 170, tones: TEAL, veins: 16, tone: 0.36, shape: 'blade', shadow: 20, flip: -1 });
  leaf(ctx, rand, { a: [80, 1460], c: [260, 1160], b: [640, 960], w: 140, tones: GREEN, veins: 13, tone: 0.3, shadow: 16, flip: -1 });
  frond(ctx, rand, { a: [1210, 1160], c: [1230, 930], b: [1330, 720], len: 150, n: 20, tones: GREEN, tone: 0.42, droop: 0.12 });
  // Monstera, the big graphic shape that balances the bird.
  monstera(ctx, rand, { x: 250, y: 150, r: 430, ang: 0.95, tones: GREEN, tone: 0.5 });
  leaf(ctx, rand, { a: [1880, -60], c: [1600, 20], b: [1330, 130], w: 130, tones: LIME, veins: 13, tone: 0.46, shape: 'blade', shadow: 14 });
  frond(ctx, rand, { a: [1130, 1470], c: [960, 1290], b: [640, 1330], len: 170, n: 22, tones: GREEN, tone: 0.42, droop: 0.1 });
  frond(ctx, rand, { a: [1010, -90], c: [1130, -20], b: [1290, 30], len: 130, n: 18, tones: GREEN, tone: 0.66 });
  butterfly(ctx, 800, 118, 1.0, 0.42);
  heliconia(ctx, { x: 1600, y: 120, s: 0.92, n: 6, lean: -4 });
}

/** A blue morpho: echoes the wing colours up in the bright gap. */
function butterfly(ctx, x, y, s, tilt) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(tilt);
  for (const side of [1, -1]) {
    ctx.save();
    ctx.scale(side * s * (side > 0 ? 1 : 0.82), s);
    const fore = spline([[4, -8], [40, -62], [104, -84], [112, -50], [82, -6], [30, 4]]);
    const hind = spline([[4, 2], [48, 0], [82, 18], [78, 56], [44, 74], [14, 40]]);
    for (const [wing, cx, cy] of [[hind, 34, 28], [fore, 48, -32]]) {
      const shrink = (k) => wing.map(([px, py]) => [cx + (px - cx) * k, cy + (py - cy) * k]);
      fillPoly(ctx, wing, css(BLUE[0]));
      fillPoly(ctx, shrink(0.8), css(BLUE[3]));
      fillPoly(ctx, shrink(0.6), css(BLUE[4]));
      fillPoly(ctx, shrink(0.34), css(BLUE[5]));
      for (let i = 0; i < 6; i++) {
        const p = wing[Math.floor((0.3 + i * 0.09) * wing.length)];
        strokeLine(ctx, [[6, -2], [cx + (p[0] - cx) * 0.8, cy + (p[1] - cy) * 0.8]], css(BLUE[1], 0.8), 2.4);
        dot(ctx, cx + (p[0] - cx) * 0.9, cy + (p[1] - cy) * 0.9, 3, css(CREAM[4]));
      }
    }
    strokeLine(ctx, spline([[2, -24], [12, -48], [26, -60]], false, 5), css(INK[1]), 2.6);
    ctx.restore();
  }
  strokeLine(ctx, [[0, -24 * s], [0, 34 * s]], css(INK[1]), 11 * s);
  strokeLine(ctx, [[1, -20 * s], [1, 6 * s]], css(INK[3]), 4 * s);
  ctx.restore();
}

function branch(ctx, rand) {
  const line = spline([[-60, 1262], [260, 1232], [640, 1218], [1000, 1176], [1400, 1120], [1880, 1010]], false, 24);
  const edge = (off) => line.map(([x, y], i) => [x, y + off * (1 + 0.1 * Math.sin(i * 0.31) + 0.05 * Math.sin(i * 0.9))]);
  const band = (o0, o1, style) => fillPoly(ctx, edge(o0).concat(edge(o1).reverse()), style);
  band(-44, 62, css(BARK[0]));
  const steps = 7;
  for (let i = 0; i < steps; i++) band(lerp(-46, 40, i / steps), 54, css(ramp(BARK, lerp(0.86, 0.14, i / (steps - 1)))));
  // Bark plates: short lengthwise flakes, lit on top.
  for (let i = 0; i < 420; i++) {
    const k = Math.floor(rand() * (line.length - 6));
    const v = rand();
    const off = lerp(-38, 50, v);
    const n = 2 + Math.floor(rand() * 4);
    const seg = line.slice(k, k + n).map(([x, y]) => [x, y + off]);
    if (seg.length < 2) continue;
    strokeLine(ctx, seg, css(ramp(BARK, lerp(0.95, 0.12, v) + (rand() - 0.5) * 0.45), 0.8), lerp(2, 7, rand()));
  }
  // Moss.
  for (let i = 0; i < 420; i++) {
    const k = Math.floor(rand() * (line.length - 1));
    if (Math.sin(k * 0.33 + 1) < 0.05) continue;
    const [x, y] = line[k];
    const r = lerp(3, 9, rand());
    oval(ctx, x + rand() * 16, y - 44 + rand() ** 2 * 26, r * 1.5, r, 0, css(ramp(LIME, 0.12 + rand() * 0.6)));
  }
}

function foreground(ctx, rand) {
  const L = (o) => leaf(ctx, rand, { shadow: 14, ...o });
  L({ a: [1290, 1420], c: [1330, 1250], b: [1250, 1090], w: 74, tones: LIME, tone: 0.36, veins: 9 });
  L({ a: [1500, 1160], c: [1700, 1210], b: [1850, 1370], w: 100, tones: GREEN, tone: 0.42, veins: 10 });
  L({ a: [1520, 1120], c: [1700, 1060], b: [1830, 900], w: 92, tones: LIME, tone: 0.4, veins: 10, flip: -1 });
  L({ a: [1470, 1130], c: [1400, 1290], b: [1420, 1400], w: 80, tones: GREEN, tone: 0.5, veins: 8 });
  hibiscus(ctx, rand, { x: 1690, y: 860, r: 142, rot: 0.5, tones: PEACH, squash: 0.8, tilt: 0.3, column: 2.6 });
  hibiscus(ctx, rand, { x: 1500, y: 1110, r: 212, rot: -0.35, tones: PINK, squash: 0.88, tilt: -0.2, column: -0.75 });
  L({ a: [-40, 1290], c: [150, 1190], b: [330, 1240], w: 80, tones: LIME, tone: 0.36, veins: 9, flip: -1 });
  L({ a: [20, 1390], c: [160, 1290], b: [330, 1335], w: 62, tones: GREEN, tone: 0.5, veins: 9, flip: -1 });
  L({ a: [60, 1180], c: [40, 1030], b: [140, 910], w: 66, tones: GREEN, tone: 0.55, veins: 8 });
  plumeria(ctx, { x: 268, y: 1060, r: 104, rot: 0.9, tint: 0.12 });
  plumeria(ctx, { x: 80, y: 1100, r: 112, rot: 0.3, tint: 0.05 });
  plumeria(ctx, { x: 190, y: 1200, r: 126, rot: -0.3 });
}

// ---------------------------------------------------------------- macaw

const BODY = spline([
  [1150, 292], [1090, 205], [990, 165], [885, 190], [808, 270], [772, 385], [742, 515], [688, 660],
  [612, 840], [575, 1000], [650, 1120], [800, 1180], [950, 1165], [1080, 1105], [1170, 990], [1205, 860],
  [1190, 740], [1140, 650], [1110, 590], [1140, 470],
]);

const FLOW = [
  [1130, 250, -0.75, -0.65], [1000, 190, -1, -0.02], [860, 230, -0.7, 0.7], [790, 310, -0.3, 0.95], [770, 440, -0.25, 1], [700, 620, -0.42, 0.9],
  [950, 560, -0.35, 0.95], [1100, 650, 0.1, 1], [1170, 800, 0.02, 1], [1130, 980, -0.35, 0.93], [980, 1120, -0.6, 0.75], [800, 1120, -0.75, 0.6],
];

function flowAt(x, y) {
  let dx = 0;
  let dy = 0;
  for (const [ax, ay, ux, uy] of FLOW) {
    const k = 1 / ((x - ax) ** 2 + (y - ay) ** 2 + 900);
    dx += ux * k;
    dy += uy * k;
  }
  return Math.atan2(dy, dx);
}

/** How brightly the sun hits the bird at a point (0..1). */
function sunAt(x, y) {
  let v = 0.46;
  for (const [cx, cy, r, k] of [
    [1060, 200, 150, 0.44], [1150, 790, 120, 0.46], [765, 380, 70, 0.2], [1040, 640, 120, -0.34],
    [1040, 1110, 190, -0.42], [890, 440, 110, -0.16], [700, 1120, 200, -0.25], [830, 620, 110, 0.12],
  ]) v += k * Math.exp(-((x - cx) ** 2 + (y - cy) ** 2) / (r * r));
  return v;
}

/** One contour feather: shadow, vane, dark flank, bright tip and barbs. */
function plume(ctx, x, y, ang, len, wid, tones, tone, tip) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(ang);
  const vane = (k) => {
    ctx.beginPath();
    ctx.moveTo(0, -wid * 0.3);
    ctx.bezierCurveTo(len * 0.4, -wid * 0.62 * k, len * 0.92, -wid * 0.6 * k, len * k, 0);
    ctx.bezierCurveTo(len * 0.92, wid * 0.6 * k, len * 0.4, wid * 0.62 * k, 0, wid * 0.3);
    ctx.closePath();
  };
  ctx.translate(len * 0.07, wid * 0.03);
  vane(1.04);
  fill(ctx, css(ramp(tones, tone - 0.34), 0.6));
  ctx.translate(-len * 0.07, -wid * 0.03);
  vane(1);
  fill(ctx, css(tip || ramp(tones, tone + 0.13)));
  vane(0.86);
  fill(ctx, css(ramp(tones, tone)));
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(len * 0.84, 0);
  ctx.bezierCurveTo(len * 0.8, wid * 0.46, len * 0.4, wid * 0.52, 0, wid * 0.28);
  fill(ctx, css(ramp(tones, tone - 0.13), 0.75));
  if (wid > 20) {
    ctx.beginPath();
    for (let i = 1; i < 5; i++) {
      const u = i * 0.17 * len;
      ctx.moveTo(u + len * 0.16, -wid * 0.34);
      ctx.lineTo(u, 0);
      ctx.lineTo(u + len * 0.16, wid * 0.34);
    }
    ctx.moveTo(0, 0);
    ctx.lineTo(len * 0.9, 0);
    ctx.strokeStyle = css(ramp(tones, tone + 0.24), 0.5);
    ctx.lineWidth = Math.max(1, wid * 0.035);
    ctx.stroke();
  }
  ctx.restore();
}

/** Long flight or tail feather along a curve, two-tone with a pale shaft. */
function quill(ctx, a, c, b, wid, tones, tone) {
  const side = (s, k, t0, t1) => {
    const pts = [];
    for (let i = 0; i <= 14; i++) {
      const t = lerp(t0, t1, i / 14);
      const p = quad(a, c, b, t);
      const d = quadDir(a, c, b, t);
      const r = wid * k * Math.pow(clamp(t * 6 + 0.4), 0.6) * Math.sqrt(1 - clamp((t - 0.82) / 0.18) ** 2.2);
      pts.push([p[0] - d[1] * r * s, p[1] + d[0] * r * s]);
    }
    return pts;
  };
  const vane = (sa, ka, sb, kb, t0, t1) => side(sa, ka, t0, t1).concat(side(sb, kb, t0, t1).reverse());
  fillPoly(ctx, vane(1, 0.62, -1, 0.62, 0, 1), css(ramp(tones, tone - 0.4)));
  fillPoly(ctx, vane(1, 0.53, 1, 0, 0, 0.99), css(ramp(tones, tone - 0.08)));
  fillPoly(ctx, vane(-1, 0.53, 1, 0, 0, 0.99), css(ramp(tones, tone + 0.12)));
  fillPoly(ctx, vane(-1, 0.5, -1, 0.3, 0.1, 0.94), css(ramp(tones, tone + 0.28), 0.9));
  const rib = [];
  for (let i = 0; i <= 12; i++) rib.push(quad(a, c, b, (i / 12) * 0.95));
  for (let i = 1; i < 16; i++) {
    const t = i / 17;
    const p = quad(a, c, b, t);
    const d = quadDir(a, c, b, t);
    for (const s of [1, -1]) {
      strokeLine(ctx, [p, [p[0] - d[1] * wid * 0.42 * s + d[0] * wid * 0.5, p[1] + d[0] * wid * 0.42 * s + d[1] * wid * 0.5]],
        css(ramp(tones, tone + (i % 2 ? 0.3 : -0.25)), 0.4), 1.6);
    }
  }
  strokeLine(ctx, rib, css(ramp(tones, tone + 0.45)), Math.max(1.5, wid * 0.06));
}

function tail(ctx) {
  const set = [
    [[660, 1090], [570, 1240], [585, 1520], 58, BLUE, 0.5], [[560, 1040], [380, 1200], [255, 1420], 56, BLUE, 0.42],
    [[640, 1080], [520, 1240], [505, 1540], 66, RED, 0.45], [[570, 1050], [410, 1220], [325, 1500], 66, RED, 0.5],
    [[600, 1060], [465, 1230], [415, 1560], 72, RED, 0.62],
  ];
  for (const [a, c, b, w, tones, tone] of set) quill(ctx, a, c, b, w, tones, tone);
}

const WING_BACK = spline([[800, 590], [704, 720], [610, 880], [535, 1040], [478, 1215]], false, 12);
const WING_FRONT = spline([[985, 690], [1000, 850], [930, 990], [780, 1110], [545, 1235]], false, 12);

function wingAt(t, s) {
  const f = clamp(t) * (WING_BACK.length - 1);
  const i = Math.min(WING_BACK.length - 2, Math.floor(f));
  const at = (e) => [lerp(e[i][0], e[i + 1][0], f - i), lerp(e[i][1], e[i + 1][1], f - i)];
  const p = at(WING_BACK);
  const q = at(WING_FRONT);
  const bow = Math.sin(Math.PI * s) * 34 * (1 - t); // the shoulder bulges upward
  return [lerp(p[0], q[0], s), lerp(p[1], q[1], s) - bow];
}

/** How far along the wing the flight feather at `s` reaches. */
const tipAt = (s) => lerp(1.0, 0.74, s ** 1.4);

const steps = (n) => Array.from({ length: n }, (_, i) => i / 20);
const WING = steps(19).map((t) => wingAt(t, 0)).concat(
  [0, 0.25, 0.5, 0.75, 1].map((s) => wingAt(tipAt(s) - 0.05, s)),
  steps(14).reverse().map((t) => wingAt(t, 1)),
);

const FACE = spline([
  [1148, 300], [1090, 282], [1020, 290], [968, 330], [944, 400], [952, 480], [1000, 545], [1065, 580], [1120, 590], [1165, 540], [1170, 420],
]);

function plumage(ctx, rand) {
  // The under-colour sits inside the outline so only feathers make the edge.
  fillPoly(ctx, BODY.map(([x, y]) => [930 + (x - 930) * 0.955, 700 + (y - 700) * 0.97]), css(RED[1]));
  // Rings around the beak base, painted from the outside in, overlap like roof tiles.
  const rings = [];
  for (let r = 70, odd = 0; r < 900; odd ^= 1) {
    const size = lerp(15, 50, clamp((r - 120) / 620));
    rings.push([r, size, odd]);
    r += size * 0.62;
  }
  for (const [r, size, odd] of rings.reverse()) {
    const n = Math.floor((TAU * r) / (size * 0.8));
    for (let i = 0; i < n; i++) {
      const th = ((i + odd * 0.5) / n) * TAU;
      const x = 1135 + Math.cos(th) * r + (rand() - 0.5) * size * 0.25;
      const y = 420 + Math.sin(th) * r + (rand() - 0.5) * size * 0.25;
      const j = rand();
      if (!inside(BODY, x, y)) continue;
      const ang = flowAt(x, y) + (j - 0.5) * 0.3;
      if (x < 960 && y < 640 && !inside(BODY, x + Math.cos(ang) * size, y + Math.sin(ang) * size)) continue;
      const tone = sunAt(x, y) + (rand() - 0.5) * 0.14;
      // Skip feathers that the wing or face will cover completely.
      const ends = [[x - size * 0.4, y - size * 0.4], [x + size * 0.4, y - size * 0.4], [x + Math.cos(ang) * size * 1.7, y + Math.sin(ang) * size * 1.7]];
      if (ends.every((e) => inside(WING, e[0], e[1])) || ends.every((e) => inside(FACE, e[0], e[1]))) continue;
      plume(ctx, x, y, ang, size * lerp(1.25, 1.5, j), size, RED, tone);
    }
  }
}

/** A single tidy row along crown and nape keeps the silhouette clean. */
function nape(ctx, rand) {
  let last = [0, 0];
  for (let i = 84; i > 8; i--) {
    const [p, q] = [BODY[i], BODY[i + 2]];
    const size = lerp(17, 36, clamp((Math.hypot(p[0] - 1135, p[1] - 420) - 160) / 420));
    if (Math.hypot(p[0] - last[0], p[1] - last[1]) < size * 0.62) continue;
    last = p;
    const ang = Math.atan2(q[1] - p[1], q[0] - p[0]);
    const [x, y] = [p[0] - Math.sin(ang) * size * 0.35, p[1] + Math.cos(ang) * size * 0.35];
    const into = inside(BODY, x, y) ? [x, y] : [p[0] + Math.sin(ang) * size * 0.35, p[1] - Math.cos(ang) * size * 0.35];
    plume(ctx, into[0], into[1], ang, size * 1.45, size, RED, sunAt(p[0], p[1]) + 0.04 + (rand() - 0.5) * 0.12);
  }
}

function wing(ctx, rand) {
  const shape = WING;
  ctx.save();
  ctx.translate(16, 24);
  fillPoly(ctx, shape, css(INK[0], 0.42));
  ctx.restore();
  fillPoly(ctx, shape, css(BLUE[0]));

  // Flight feathers, longest at the back.
  const n = 10;
  for (let i = 0; i < n; i++) {
    const s = 1 - i / (n - 1);
    const end = tipAt(s);
    const a = wingAt(0.42, s * 0.94 + 0.03);
    const b = wingAt(end, s * 0.96 + 0.02);
    const m = wingAt((0.42 + end) / 2, s * 0.95 + 0.04);
    const c = [m[0] * 2 - (a[0] + b[0]) / 2, m[1] * 2 - (a[1] + b[1]) / 2];
    quill(ctx, a, c, b, 62, BLUE, 0.5 + 0.14 * Math.sin(i * 1.9) + s * 0.08);
  }
  // Coverts from the wing middle up to the shoulder: blue, green, gold, red.
  const rows = [
    [0.52, 9, 104, 60, BLUE, 0.66, null], [0.455, 9, 92, 58, JADE, 0.5, BLUE[3]], [0.395, 10, 84, 52, JADE, 0.72, JADE[2]],
    [0.335, 10, 80, 50, GOLD, 0.62, JADE[3]], [0.28, 11, 72, 46, GOLD, 0.7, null], [0.225, 11, 66, 42, GOLD, 0.5, GOLD[2]],
    [0.175, 12, 58, 38, RED, 0.72, GOLD[2]], [0.13, 12, 54, 35, RED, 0.62, null], [0.085, 13, 50, 33, RED, 0.6, null],
    [0.045, 13, 46, 31, RED, 0.66, null], [0.005, 13, 44, 30, RED, 0.72, null],
  ];
  rows.forEach(([t, count, len, wid, tones, tone, tip], r) => {
    for (let i = 0; i < count; i++) {
      const s = (i + (r % 2) * 0.5) / (count - 0.5);
      const p = wingAt(t, s);
      const q = wingAt(t + 0.08, s);
      const ang = Math.atan2(q[1] - p[1], q[0] - p[0]) + (rand() - 0.5) * 0.12;
      const lit = 0.12 * Math.sin(Math.PI * clamp(s * 1.1)) - 0.06;
      plume(ctx, p[0], p[1], ang, len, wid * 1.12, tones, tone + lit + (rand() - 0.5) * 0.14, tip);
    }
  });
}

function face(ctx, rand) {
  const patch = FACE;
  fillPoly(ctx, patch, css(CREAM[2]));
  ctx.save();
  trace(ctx, patch);
  ctx.clip();
  const g = ctx.createLinearGradient(1130, 280, 1000, 590);
  g.addColorStop(0, css(CREAM[4]));
  g.addColorStop(0.5, css(CREAM[3]));
  g.addColorStop(1, css(CREAM[1]));
  ctx.fillStyle = g;
  ctx.fillRect(900, 250, 320, 380);
  glow(ctx, 1180, 480, 110, CREAM[0], 0.75);
  glow(ctx, 950, 500, 90, CREAM[0], 0.5);
  glow(ctx, 1062, 356, 78, PINK[4], 0.55);
  // Skin folds, then the fine rows of red feathers that make a macaw a macaw.
  for (let i = 0; i < 9; i++) {
    const o = i * 22;
    strokeLine(ctx, spline([[1150, 392 + o], [1080, 418 + o], [1000, 400 + o], [940, 340 + o]], false, 6), css(CREAM[i % 2 ? 4 : 1], 0.6), 6);
  }
  for (let i = 0; i < 7; i++) {
    const o = i * 27;
    const row = spline([[1146, 398 + o], [1085, 424 + o], [1010, 408 + o], [950, 344 + o]], false, 6);
    for (let k = 0; k < row.length - 1; k++) {
      const [x, y] = row[k];
      const ang = Math.atan2(row[k + 1][1] - y, row[k + 1][0] - x) + Math.PI - 0.8 + (rand() - 0.5) * 0.5;
      const [dx, dy] = [Math.cos(ang), Math.sin(ang)];
      const l = lerp(11, 19, rand());
      const t = lerp(3.2, 5, rand());
      const tuft = [[x, y], [x + dx * l * 0.5 - dy * t, y + dy * l * 0.5 + dx * t], [x + dx * l, y + dy * l], [x + dx * l * 0.5 + dy * t, y + dy * l * 0.5 - dx * t]];
      fillPoly(ctx, spline(tuft, true, 4), css(ramp(RED, 0.22 + rand() * 0.4)));
    }
  }
  ctx.restore();
  // Red feather tips break up the hard edge of the patch.
  patch.forEach((p, i) => {
    if (i % 3 || p[0] > 1130) return;
    const ang = Math.atan2(p[1] - 430, p[0] - 1070);
    plume(ctx, p[0] - Math.cos(ang) * 4, p[1] - Math.sin(ang) * 4, ang + (rand() - 0.5) * 0.3, 26, 17, RED, sunAt(p[0], p[1]) + 0.03);
  });

  const [ex, ey] = [1062, 352];
  const disc = (r, style, dx = 0, dy = 0, k = 0.92) => oval(ctx, ex + dx, ey + dy, r, r * k, -0.15, style);
  disc(43, css(CREAM[1]));
  disc(37, css(CREAM[2]), 1, 1);
  disc(30, css(INK[1]));
  disc(26, css(GOLD[2]));
  disc(23, css(GOLD[4]), 0, 2);
  disc(18, css(GOLD[5]), 1, 5);
  disc(14.5, css(INK[0]), 1, 0, 1);
  // The lid cuts across the top of the iris: a calm eye, not a startled one.
  fillPoly(ctx, spline([[1028, 346], [1041, 322], [1066, 314], [1090, 324], [1098, 342], [1082, 328], [1060, 324], [1041, 331]]), css(CREAM[1]));
  strokeLine(ctx, spline([[1033, 341], [1044, 331], [1061, 325], [1080, 328], [1092, 338]], false, 6), css(INK[0]), 6);
  disc(5.5, '#ffffff', 8, -8, 1);
}

function beak(ctx, rand) {
  const upper = spline([
    [1132, 300], [1190, 262], [1262, 268], [1330, 318], [1372, 400], [1384, 500], [1366, 600], [1336, 682],
    [1318, 620], [1296, 560], [1256, 522], [1200, 512], [1140, 520], [1126, 420],
  ]);
  ctx.save();
  trace(ctx, BODY);
  ctx.clip();
  ctx.translate(-12, 14);
  fillPoly(ctx, upper, css(CREAM[0], 0.6));
  ctx.restore();
  // Lower mandible first: the upper one closes over it.
  const lower = spline([[1124, 500], [1200, 505], [1262, 528], [1284, 562], [1256, 606], [1206, 640], [1156, 640], [1118, 590]]);
  fillPoly(ctx, lower, css(INK[1]));
  ctx.save();
  trace(ctx, lower);
  ctx.clip();
  fillPoly(ctx, spline([[1134, 566], [1190, 580], [1262, 570], [1244, 604], [1200, 628], [1156, 626], [1128, 600]]), css(INK[2]));
  fillPoly(ctx, spline([[1156, 592], [1198, 600], [1238, 592], [1206, 614], [1168, 614]]), css(INK[3]));
  ctx.restore();

  fillPoly(ctx, upper, css(HORN[3]));
  ctx.save();
  trace(ctx, upper);
  ctx.clip();
  const g = ctx.createLinearGradient(1290, 270, 1170, 540);
  g.addColorStop(0, css(HORN[5]));
  g.addColorStop(0.45, css(HORN[3]));
  g.addColorStop(1, css(HORN[1]));
  ctx.fillStyle = g;
  ctx.fillRect(1100, 240, 320, 460);
  // Growth ridges follow the curve of the bill.
  for (let i = 0; i < 9; i++) {
    const k = i * 24;
    strokeLine(ctx, spline([[1150 + k, 262 + i * 3], [1190 + k * 0.95, 380 + i * 6], [1172 + k * 1.02, 540 + i * 13]], false, 8),
      css(i % 2 ? HORN[4] : HORN[2], 0.34), i % 2 ? 11 : 7);
  }
  // Fine scratches and flakes give the horn some age.
  for (let i = 0; i < 90; i++) {
    const [x, y] = [1160 + rand() * 220, 280 + rand() * 300];
    const l = lerp(14, 46, rand());
    const lean = lerp(0.55, -0.12, (y - 280) / 300);
    strokeLine(ctx, [[x, y], [x + l * lean, y + l]], css(HORN[rand() < 0.6 ? 5 : 2], 0.4), lerp(2, 5.5, rand()));
  }
  // Dark cutting edge and tip.
  fillPoly(ctx, spline([[1126, 452], [1170, 470], [1240, 478], [1300, 520], [1340, 560], [1390, 560], [1390, 700], [1300, 700], [1240, 540], [1120, 540]]), css(HORN[1], 0.7));
  fillPoly(ctx, spline([[1120, 470], [1160, 490], [1236, 498], [1290, 540], [1336, 596], [1392, 590], [1370, 710], [1300, 700], [1230, 540], [1110, 545]]), css(INK[1]));
  fillPoly(ctx, spline([[1346, 604], [1366, 598], [1350, 650], [1338, 664]]), css(INK[3]));
  // Shine along the top.
  fillPoly(ctx, spline([[1186, 288], [1250, 282], [1312, 318], [1350, 396], [1356, 440], [1330, 384], [1290, 330], [1240, 304]]), css(HORN[5]));
  fillPoly(ctx, spline([[1364, 444], [1374, 500], [1366, 562], [1360, 500]]), css(HORN[4]));
  ctx.restore();
  strokeLine(ctx, upper.slice(76, 121), css(INK[1]), 3);
  strokeLine(ctx, upper.slice(84, 114).map(([x, y]) => [x + 3, y - 8]), css(INK[3]), 5);
  // Nostril and the bare cere at the root of the bill.
  fillPoly(ctx, spline([[1126, 306], [1158, 284], [1172, 320], [1160, 380], [1150, 450], [1132, 500], [1118, 420]]), css(CREAM[2]));
  fillPoly(ctx, spline([[1130, 312], [1152, 296], [1160, 318], [1148, 350], [1134, 420], [1124, 400]]), css(CREAM[3]));
  fillPoly(ctx, spline([[1146, 318], [1158, 312], [1160, 326], [1150, 332]]), css(CREAM[0]));
}

function feet(ctx) {
  const toe = (x, y, len, lean) => {
    const pts = spline([[x, y], [x + lean * 0.5 + 8, y + len * 0.3], [x + lean, y + len * 0.72], [x + lean * 0.9, y + len]], false, 6);
    strokeLine(ctx, pts, css(INK[0]), 38);
    strokeLine(ctx, pts, css(INK[2]), 30);
    strokeLine(ctx, pts.map(([px, py]) => [px + 6, py - 2]), css(INK[3]), 15);
    pts.forEach(([px, py], i) => {
      if (i % 3 === 1) strokeLine(ctx, [[px - 12, py - 2], [px, py + 4], [px + 12, py - 2]], css(INK[i % 2 ? 4 : 1], 0.9), 4);
    });
    const [tx, ty] = pts[pts.length - 1];
    fillPoly(ctx, spline([[tx - 13, ty], [tx + 13, ty], [tx + 8, ty + 22], [tx - 6, ty + 40], [tx - 9, ty + 20]]), css(INK[0]));
  };
  toe(900, 1142, 84, -14);
  toe(946, 1138, 90, 2);
  toe(1040, 1122, 84, -8);
  toe(1086, 1110, 88, 10);
}

/**
 * Paints the whole picture.
 * @param {CanvasRenderingContext2D} ctx target; its state is restored afterwards
 * @param {number} w width to fill in pixels
 * @param {number} h height to fill in pixels (4:3)
 */
function draw(ctx, w, h) {
  const rand = seeded(20251);
  ctx.save();
  ctx.scale(w / W, h / H);
  ctx.beginPath();
  ctx.rect(0, 0, W, H);
  ctx.clip();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  backdrop(ctx, rand);
  jungle(ctx, rand);
  tail(ctx);
  branch(ctx, rand);
  feet(ctx);
  plumage(ctx, rand);
  nape(ctx, rand);
  face(ctx, rand);
  beak(ctx, rand);
  wing(ctx, rand);
  foreground(ctx, rand);
  ctx.restore();
}

export default { id: 'macaw', title: 'Scarlet macaw', draw };
