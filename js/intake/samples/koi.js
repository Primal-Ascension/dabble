/**
 * "Koi Pond": an original sample picture drawn entirely in code.
 *
 * Everything is laid out in an 1800x1350 reference space and scaled to the
 * canvas, so the picture is the same at every size. Layers run from the pond
 * bed upwards: pebbles, water, light net, fish, surface, pads, blossoms.
 */

const W = 1800;
const H = 1350;
const TAU = Math.PI * 2;

const lerp = (a, b, t) => a + (b - a) * t;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const mix = (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
const css = (c, a = 1) => `rgba(${Math.round(c[0])},${Math.round(c[1])},${Math.round(c[2])},${a})`;
const WHITE = [255, 255, 255];
const NIGHT = [4, 28, 44];

/** Seeded generator (mulberry32). Each layer has its own seed, so tuning one layer leaves the others alone. */
function rng(seed) {
  let s = seed >>> 0;
  const next = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  next.range = (a, b) => a + (b - a) * next();
  next.pick = (list) => list[Math.floor(next() * list.length)];
  return next;
}

/** Adds a smooth closed curve through the midpoints of `pts` to the current path. */
function smoothClosed(ctx, pts) {
  const n = pts.length;
  ctx.moveTo((pts[n - 1][0] + pts[0][0]) / 2, (pts[n - 1][1] + pts[0][1]) / 2);
  for (let i = 0; i < n; i++) {
    const p = pts[i];
    const q = pts[(i + 1) % n];
    ctx.quadraticCurveTo(p[0], p[1], (p[0] + q[0]) / 2, (p[1] + q[1]) / 2);
  }
  ctx.closePath();
}

function fillShape(ctx, pts, style) {
  ctx.beginPath();
  smoothClosed(ctx, pts);
  ctx.fillStyle = style;
  ctx.fill();
}

/** Wobbly ellipse as control points. */
function blobPoints(r, x, y, rx, ry, rot, n, wobble) {
  const pts = [];
  const c = Math.cos(rot);
  const s = Math.sin(rot);
  for (let i = 0; i < n; i++) {
    const a = (i / n) * TAU;
    const k = 1 + r.range(-wobble, wobble);
    const px = Math.cos(a) * rx * k;
    const py = Math.sin(a) * ry * k;
    pts.push([x + px * c - py * s, y + px * s + py * c]);
  }
  return pts;
}

// ---------------------------------------------------------------- pond bed

const STONES = [
  [214, 186, 136], [178, 140, 92], [124, 134, 138], [82, 112, 134], [236, 222, 190], [172, 92, 62], [66, 82, 98],
  [134, 156, 128], [206, 152, 88], [92, 124, 98], [194, 118, 86], [104, 92, 118], [226, 196, 160], [70, 100, 96],
];

function drawBed(ctx) {
  const r = rng(11);
  ctx.fillStyle = 'rgb(20,46,52)';
  ctx.fillRect(0, 0, W, H);
  // Big stones claim room first; smaller ones fill the gaps. The grid keeps the overlap test cheap.
  const cell = 80;
  const cols = Math.ceil(W / cell) + 3;
  const grid = new Map();
  const place = (x, y, rad, slack) => {
    const cx = Math.floor(x / cell);
    const cy = Math.floor(y / cell);
    for (let j = -2; j <= 2; j++) {
      for (let i = -2; i <= 2; i++) {
        for (const o of grid.get((cy + j) * cols + cx + i) || []) {
          if (Math.hypot(o[0] - x, o[1] - y) < (o[2] + rad) * slack) return false;
        }
      }
    }
    const key = cy * cols + cx;
    if (!grid.has(key)) grid.set(key, []);
    grid.get(key).push([x, y, rad]);
    return true;
  };
  for (const [tries, lo, hi, slack] of [[260, 46, 74, 0.92], [900, 24, 40, 0.9], [2600, 10, 20, 0.92]]) {
    for (let i = 0; i < tries; i++) {
      const x = r.range(-20, W + 20);
      const y = r.range(-20, H + 20);
      const rad = r.range(lo, hi);
      if (place(x, y, rad, slack)) drawStone(ctx, r, x, y, rad);
    }
  }
}

function drawStone(ctx, r, x, y, rad) {
  const base = mix(r.pick(STONES), r.pick(STONES), r() * 0.4);
  const rot = r() * TAU;
  const rx = rad * r.range(0.98, 1.16);
  const ry = rad * r.range(0.74, 0.96);
  const pts = blobPoints(r, x, y, rx, ry, rot, 8, 0.1);
  const about = (k, dx, dy) => pts.map(([px, py]) => [x + (px - x) * k + dx * rad, y + (py - y) * k + dy * rad]);
  fillShape(ctx, about(1.04, 0.1, 0.14), 'rgba(8,24,32,0.55)');
  fillShape(ctx, pts, css(mix(base, NIGHT, 0.34)));
  fillShape(ctx, about(0.86, -0.07, -0.09), css(base));
  if (rad < 14) return;
  fillShape(ctx, about(0.54, -0.17, -0.2), css(mix(base, WHITE, 0.26), 0.85));
  const kind = r();
  if (kind < 0.3) {
    ctx.save();
    ctx.beginPath();
    smoothClosed(ctx, pts);
    ctx.clip();
    ctx.strokeStyle = css(mix(base, WHITE, 0.55), 0.6);
    ctx.lineWidth = rad * 0.1;
    ctx.beginPath();
    for (let i = -1; i <= 1; i++) {
      const o = i * rad * 0.42;
      ctx.moveTo(x - rad * 1.2, y + o - rad * 0.3);
      ctx.quadraticCurveTo(x, y + o + rad * 0.24, x + rad * 1.2, y + o - rad * 0.12);
    }
    ctx.stroke();
    ctx.restore();
  } else if (kind < 0.62) {
    ctx.fillStyle = css(mix(base, NIGHT, 0.5), 0.5);
    ctx.beginPath();
    for (let i = 0; i < 9; i++) {
      const a = r() * TAU;
      const d = r() * rad * 0.62;
      const px = x + Math.cos(a) * d;
      const py = y + Math.sin(a) * d;
      const s = rad * r.range(0.03, 0.08);
      ctx.moveTo(px + s, py);
      ctx.arc(px, py, s, 0, TAU);
    }
    ctx.fill();
  }
}

// ------------------------------------------------------------------- water

function drawWater(ctx) {
  const wash = ctx.createLinearGradient(0, 0, W, H);
  wash.addColorStop(0, 'rgba(4,92,124,0.42)');
  wash.addColorStop(0.45, 'rgba(8,146,166,0.26)');
  wash.addColorStop(1, 'rgba(8,50,104,0.50)');
  ctx.fillStyle = wash;
  ctx.fillRect(0, 0, W, H);
  const sun = ctx.createRadialGradient(930, 600, 60, 930, 640, 780);
  sun.addColorStop(0, 'rgba(84,240,212,0.36)');
  sun.addColorStop(0.45, 'rgba(16,186,196,0.28)');
  sun.addColorStop(1, 'rgba(10,80,110,0)');
  ctx.fillStyle = sun;
  ctx.fillRect(0, 0, W, H);
  const edge = ctx.createRadialGradient(920, 660, 520, 900, 675, 1180);
  edge.addColorStop(0, 'rgba(3,26,52,0)');
  edge.addColorStop(1, 'rgba(3,26,52,0.72)');
  ctx.fillStyle = edge;
  ctx.fillRect(0, 0, W, H);
}

/** The wandering net of light on the pond bed: a jittered honeycomb with bent edges. */
function drawLightNet(ctx, seed, size, color, strength) {
  const r = rng(seed);
  const cols = Math.ceil(W / (size * 1.5)) + 3;
  const rows = Math.ceil(H / (size * Math.sqrt(3))) + 3;
  const end = size * 0.07;
  const nodes = new Map();
  const node = (x, y) => {
    const key = `${Math.round(x)},${Math.round(y)}`;
    let n = nodes.get(key);
    if (!n) {
      n = [x + r.range(-0.42, 0.42) * size, y + r.range(-0.42, 0.42) * size];
      nodes.set(key, n);
    }
    return n;
  };
  const glow = new Path2D();
  const core = new Path2D();
  // Light pools where the lines meet, so each strand is fat at its ends and thin in the middle.
  const strand = (p, a, b, m, half, waist) => {
    const d = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const nx = -(b[1] - a[1]) / d;
    const ny = (b[0] - a[0]) / d;
    p.moveTo(a[0] + nx * half, a[1] + ny * half);
    p.quadraticCurveTo(m[0] + nx * waist, m[1] + ny * waist, b[0] + nx * half, b[1] + ny * half);
    p.lineTo(b[0] - nx * half, b[1] - ny * half);
    p.quadraticCurveTo(m[0] - nx * waist, m[1] - ny * waist, a[0] - nx * half, a[1] - ny * half);
    p.closePath();
  };
  for (let i = -1; i < cols; i++) {
    for (let j = -1; j < rows; j++) {
      const cx = i * size * 1.5;
      const cy = (j + (i & 1) * 0.5) * size * Math.sqrt(3);
      for (let k = 0; k < 3; k++) {
        const a = node(cx + Math.cos((k * Math.PI) / 3) * size, cy + Math.sin((k * Math.PI) / 3) * size);
        const b = node(cx + Math.cos(((k + 1) * Math.PI) / 3) * size, cy + Math.sin(((k + 1) * Math.PI) / 3) * size);
        const m = [(a[0] + b[0]) / 2 + r.range(-0.62, 0.62) * size, (a[1] + b[1]) / 2 + r.range(-0.62, 0.62) * size];
        strand(glow, a, b, m, end * 1.9, end * 0.8);
        strand(core, a, b, m, end, -end * 0.68);
      }
    }
  }
  for (const n of nodes.values()) {
    core.moveTo(n[0] + end, n[1]);
    core.arc(n[0], n[1], end, 0, TAU, true);
  }
  ctx.fillStyle = css(color, strength * 0.3);
  ctx.fill(glow);
  ctx.fillStyle = css(mix(color, WHITE, 0.4), strength);
  ctx.fill(core);
}

// --------------------------------------------------------------------- koi

const PROFILE = [
  [0, 0], [0.008, 0.24], [0.022, 0.4], [0.05, 0.55], [0.09, 0.68], [0.15, 0.81], [0.24, 0.94], [0.34, 1],
  [0.46, 0.97], [0.6, 0.82], [0.74, 0.6], [0.86, 0.41], [0.95, 0.31], [1, 0.29],
];

function halfWidth(u) {
  let i = 1;
  while (i < PROFILE.length - 1 && PROFILE[i][0] < u) i++;
  const [u0, w0] = PROFILE[i - 1];
  const [u1, w1] = PROFILE[i];
  return lerp(w0, w1, clamp((u - u0) / (u1 - u0), 0, 1));
}

/**
 * Builds a body frame from a cubic spine (head to tail base).
 * `pt(u, v)` maps length u (0..1) and side v (-1..1) to the picture.
 */
function makeBody(spine, girth) {
  const [a, b, c, d] = spine;
  const raw = [];
  let total = 0;
  for (let i = 0; i <= 120; i++) {
    const t = i / 120;
    const s = 1 - t;
    const k = [s * s * s, 3 * s * s * t, 3 * s * t * t, t * t * t];
    const x = k[0] * a[0] + k[1] * b[0] + k[2] * c[0] + k[3] * d[0];
    const y = k[0] * a[1] + k[1] * b[1] + k[2] * c[1] + k[3] * d[1];
    if (i) total += Math.hypot(x - raw[i - 1][0], y - raw[i - 1][1]);
    raw.push([x, y, total]);
  }
  const at = (u) => {
    const want = clamp(u, 0, 1) * total;
    let lo = 0;
    let hi = 120;
    while (hi - lo > 1) {
      const m = (lo + hi) >> 1;
      if (raw[m][2] <= want) lo = m; else hi = m;
    }
    const p = raw[lo];
    const q = raw[hi];
    const t = (want - p[2]) / (q[2] - p[2]);
    const before = raw[Math.max(0, lo - 3)];
    const after = raw[Math.min(120, hi + 3)];
    return [lerp(p[0], q[0], t), lerp(p[1], q[1], t), Math.atan2(after[1] - before[1], after[0] - before[0])];
  };
  const pt = (u, v) => {
    const [x, y, ang] = at(u);
    const o = v * halfWidth(u) * girth;
    return [x - Math.sin(ang) * o, y + Math.cos(ang) * o];
  };
  const outline = (v0, v1, from = 0, to = 1) => {
    const pts = [];
    for (let i = 0; i <= 44; i++) pts.push(pt(lerp(from, to, Math.pow(i / 44, 1.5)), v0));
    for (let i = 44; i >= 0; i--) pts.push(pt(lerp(from, to, Math.pow(i / 44, 1.5)), v1));
    return pts;
  };
  return { at, pt, outline, length: total };
}

/** Fan of curved rays used for every fin. `ray(t)` gives angle, length and bend for t in 0..1. */
function drawFan(ctx, from, to, ray, rays, inner, outer, line) {
  const tips = [];
  const curves = [];
  let reach = 0;
  for (let i = 0; i <= rays; i++) {
    const t = i / rays;
    const x = lerp(from[0], to[0], t);
    const y = lerp(from[1], to[1], t);
    const [ang, len, bend] = ray(t);
    const mx = x + Math.cos(ang) * len * 0.55;
    const my = y + Math.sin(ang) * len * 0.55;
    const ex = mx + Math.cos(ang + bend) * len * 0.5;
    const ey = my + Math.sin(ang + bend) * len * 0.5;
    tips.push([ex, ey]);
    curves.push([x, y, mx, my, ex, ey]);
    reach = Math.max(reach, Math.hypot(ex - x, ey - y));
  }
  const first = curves[0];
  const last = curves[rays];
  ctx.beginPath();
  ctx.moveTo(first[0], first[1]);
  ctx.quadraticCurveTo(first[2], first[3], first[4], first[5]);
  for (let i = 1; i <= rays; i++) {
    // Pulling the edge in between rays gives the fin a soft scalloped hem.
    const cx = lerp((tips[i - 1][0] + tips[i][0]) / 2, curves[i][2], 0.06);
    const cy = lerp((tips[i - 1][1] + tips[i][1]) / 2, curves[i][3], 0.06);
    ctx.quadraticCurveTo(cx, cy, tips[i][0], tips[i][1]);
  }
  ctx.quadraticCurveTo(last[2], last[3], last[0], last[1]);
  ctx.closePath();
  const cx = (from[0] + to[0]) / 2;
  const cy = (from[1] + to[1]) / 2;
  const g = ctx.createRadialGradient(cx, cy, 2, cx, cy, reach);
  g.addColorStop(0, css(inner, 0.98));
  g.addColorStop(0.45, css(mix(inner, outer, 0.6), 0.9));
  g.addColorStop(1, css(outer, 0.7));
  ctx.fillStyle = g;
  ctx.fill();
  ctx.strokeStyle = css(line, 0.6);
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.beginPath();
  for (let i = 1; i < rays; i++) {
    const c = curves[i];
    ctx.moveTo(c[0], c[1]);
    ctx.quadraticCurveTo(c[2], c[3], lerp(c[2], c[4], 0.9), lerp(c[3], c[5], 0.9));
  }
  ctx.lineWidth = 1.8;
  ctx.stroke();
}

function drawTail(ctx, body, fish) {
  const [, , ang] = body.at(1);
  const T = body.length * fish.tail;
  drawFan(ctx, body.pt(0.97, -0.96), body.pt(0.97, 0.96), (t) => {
    const s = 1 - t * 2;
    const a = Math.abs(s);
    return [ang - s * 0.62, T * (0.5 + 0.5 * Math.pow(a, 1.1) - 0.16 * Math.pow(a, 6)), fish.curl + s * 0.42];
  }, 18, fish.fin[0], fish.fin[1], fish.fin[2]);
}

function drawSideFins(ctx, body, fish) {
  for (const [u, size, sweep, rays] of [[0.6, 0.13, 0.62, 7], [0.235, 0.235, 0.98, 11]]) {
    for (const side of [-1, 1]) {
      const [, , ang] = body.at(u);
      const len = body.length * size;
      drawFan(ctx, body.pt(u, side * 0.86), body.pt(u + 0.06, side * 0.84), (t) => [
        ang + side * (sweep - t * 0.72), len * (1 - 0.46 * t * t), -side * 0.34,
      ], rays, fish.fin[0], fish.fin[1], fish.fin[2]);
    }
  }
}

function drawScales(ctx, body, fish, r) {
  const across = 11;
  const rows = Math.round((body.length * 0.78) / fish.scale);
  const du = 0.78 / rows;
  const edges = new Path2D();
  const glints = new Path2D();
  const tones = [new Path2D(), new Path2D(), new Path2D()];
  for (let i = 0; i < rows; i++) {
    const u = 0.2 + i * du;
    for (let j = 0; j <= across; j++) {
      const v = ((j + (i & 1) * 0.5) / across) * 2 - 1;
      const cheek = 1 - Math.pow((Math.abs(v) - 0.65) / 0.45, 2);
      if (v > 1.05 || u < 0.205 + 0.045 * cheek) continue;
      const dv = 1 / across;
      const a = body.pt(u, v - dv);
      const b = body.pt(u, v + dv);
      const tip = body.pt(u + du * 2.1, v);
      edges.moveTo(a[0], a[1]);
      edges.quadraticCurveTo(tip[0], tip[1], b[0], b[1]);
      const tone = tones[Math.floor(r() * 4)];
      if (tone) {
        const back = body.pt(u - du * 0.7, v);
        tone.moveTo(a[0], a[1]);
        tone.quadraticCurveTo(tip[0], tip[1], b[0], b[1]);
        tone.quadraticCurveTo(back[0], back[1], a[0], a[1]);
      }
      const g0 = body.pt(u + du * 0.25, v - dv * 0.42);
      const g1 = body.pt(u + du * 0.25, v + dv * 0.42);
      const g2 = body.pt(u + du * 1.1, v);
      glints.moveTo(g0[0], g0[1]);
      glints.quadraticCurveTo(g2[0], g2[1], g1[0], g1[1]);
    }
  }
  ctx.fillStyle = css(fish.scaleDark, 0.2);
  ctx.fill(tones[0]);
  ctx.fillStyle = css(fish.scaleDark, 0.1);
  ctx.fill(tones[1]);
  ctx.fillStyle = css(fish.scaleLight, 0.26);
  ctx.fill(tones[2]);
  ctx.fillStyle = css(fish.scaleLight, 0.24);
  ctx.fill(glints);
  ctx.strokeStyle = css(fish.scaleDark, 0.5);
  ctx.lineWidth = 1.7;
  ctx.stroke(edges);
}

function drawHead(ctx, body, fish) {
  const curve = (list, color, alpha, width) => {
    ctx.strokeStyle = css(color, alpha);
    ctx.lineWidth = width;
    ctx.beginPath();
    for (const [p, c, q] of list) {
      const a = body.pt(p[0], p[1]);
      const m = body.pt(c[0], c[1]);
      const b = body.pt(q[0], q[1]);
      ctx.moveTo(a[0], a[1]);
      ctx.quadraticCurveTo(m[0], m[1], b[0], b[1]);
    }
    ctx.stroke();
  };
  const both = (p, c, q) => [-1, 1].map((s) => [[p[0], p[1] * s], [c[0], c[1] * s], [q[0], q[1] * s]]);
  const g = fish.girth;
  curve(both([0.135, 1.05], [0.275, 0.95], [0.205, 0.12]), fish.scaleDark, 0.55, g * 0.045);
  curve(both([0.15, 1.05], [0.29, 0.93], [0.216, 0.12]), fish.scaleLight, 0.6, g * 0.035);
  curve(both([0.045, 0.34], [0.1, 0.5], [0.17, 0.4]), fish.scaleDark, 0.22, g * 0.04);
  const gleam = (v0, v1) => [0.035, 0.08, 0.13, 0.175].map((u, i) => body.pt(u, i % 3 ? v1 : v0));
  const c = fish.lit * 0.16;
  fillShape(ctx, [...gleam(c, c + 0.13), ...gleam(c, c - 0.13).reverse()], css(fish.shine, 0.34));
  for (const s of [-1, 1]) {
    const e = body.pt(0.088, s * 0.8);
    const dot = (rad, style, dx = 0, dy = 0) => {
      ctx.fillStyle = style;
      ctx.beginPath();
      ctx.arc(e[0] + dx, e[1] + dy, rad, 0, TAU);
      ctx.fill();
    };
    dot(g * 0.135, css(fish.scaleDark, 0.6));
    dot(g * 0.112, 'rgb(236,186,92)');
    dot(g * 0.078, 'rgb(12,14,22)');
    dot(g * 0.03, 'rgb(255,255,255)', -g * 0.03, -g * 0.035);
    const n = body.pt(0.036, s * 0.42);
    ctx.fillStyle = css(fish.scaleDark, 0.7);
    ctx.beginPath();
    ctx.arc(n[0], n[1], g * 0.035, 0, TAU);
    ctx.fill();
  }
}

function drawBarbels(ctx, body, fish) {
  const [hx, hy, ang] = body.at(0);
  ctx.strokeStyle = css(mix(fish.base, fish.scaleDark, 0.25));
  ctx.lineWidth = fish.girth * 0.05;
  ctx.lineCap = 'round';
  ctx.beginPath();
  for (const s of [-1, 1]) {
    const p = body.pt(0.016, s * 0.8);
    const a = ang + Math.PI - s * 0.85;
    const k = fish.girth * 0.42;
    ctx.moveTo(p[0], p[1]);
    ctx.quadraticCurveTo(p[0] + Math.cos(a) * k * 0.7, p[1] + Math.sin(a) * k * 0.7,
      p[0] + Math.cos(a - s * 0.7) * k, p[1] + Math.sin(a - s * 0.7) * k);
  }
  ctx.stroke();
  // Pale lips.
  ctx.fillStyle = css(mix(fish.base, WHITE, 0.4));
  ctx.beginPath();
  ctx.ellipse(hx + Math.cos(ang) * fish.girth * 0.05, hy + Math.sin(ang) * fish.girth * 0.05,
    fish.girth * 0.09, fish.girth * 0.21, ang, 0, TAU);
  ctx.fill();
}

function drawDorsal(ctx, body, fish) {
  const side = fish.lean;
  const n = 16;
  const root = [];
  const tips = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const u = lerp(0.35, 0.68, t);
    root.push(body.pt(u, 0));
    const rise = Math.sin(Math.pow(t, 0.55) * Math.PI) * 0.4 + 0.04;
    tips.push(body.pt(u + 0.055 + 0.03 * t, side * rise * (1.05 - 0.2 * t) * (1 + (1 - halfWidth(u)))));
  }
  const shadow = [...root, ...tips.slice().reverse()].map(([x, y]) => [x + 9, y + 13]);
  fillShape(ctx, shadow, css(fish.scaleDark, 0.25));
  ctx.beginPath();
  ctx.moveTo(root[0][0], root[0][1]);
  for (const p of tips) ctx.lineTo(p[0], p[1]);
  for (let i = n; i >= 0; i--) ctx.lineTo(root[i][0], root[i][1]);
  ctx.closePath();
  ctx.fillStyle = css(mix(fish.fin[0], fish.fin[1], 0.45), 0.94);
  ctx.fill();
  ctx.strokeStyle = css(fish.fin[2], 0.7);
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.beginPath();
  for (let i = 1; i < n; i++) {
    ctx.moveTo(root[i][0], root[i][1]);
    ctx.lineTo(tips[i][0], tips[i][1]);
  }
  ctx.stroke();
}

function drawKoi(ctx, fish) {
  const body = makeBody(fish.spine, fish.girth);
  const r = rng(fish.seed);
  const skin = body.outline(-1, 1);
  // The shadow lands on the bed well below the fish; stacked copies soften its edge.
  for (let k = 0; k < 4; k++) {
    const grow = 1.12 - k * 0.09;
    const [mx, my] = body.at(0.5);
    const cast = skin.map(([x, y]) => [mx + (x - mx) * grow + fish.drop * 0.7, my + (y - my) * grow + fish.drop]);
    fillShape(ctx, cast, css(NIGHT, 0.17));
  }
  drawTail(ctx, body, fish);
  drawSideFins(ctx, body, fish);
  drawBarbels(ctx, body, fish);

  ctx.save();
  ctx.beginPath();
  smoothClosed(ctx, skin);
  ctx.clip();
  ctx.fillStyle = css(fish.base);
  ctx.fill();
  for (const [u, v, ru, rv, color] of fish.patches) {
    const pts = blobPoints(r, 0, 0, 1, 1, 0, 11, 0.3);
    const at = (k) => pts.map(([a, b]) => body.pt(clamp(u + a * ru * k, 0.002, 1), v + b * rv * k));
    fillShape(ctx, at(1.07), css(mix(color, fish.base, 0.45)));
    fillShape(ctx, at(1), css(color));
    fillShape(ctx, at(0.66), css(mix(color, fish.deep || NIGHT, 0.14), 0.7));
  }
  drawScales(ctx, body, fish, r);
  // Rounded volume: dark flanks, then a lit ridge on the side facing the sun.
  for (let k = 0; k < 6; k++) {
    const inset = 1 - k * 0.075;
    fillShape(ctx, body.outline(inset, 1.3), css(fish.flank, 0.13 + (fish.lit > 0 ? 0 : 0.04)));
    fillShape(ctx, body.outline(-inset, -1.3), css(fish.flank, 0.13 + (fish.lit > 0 ? 0.04 : 0)));
  }
  for (let k = 0; k < 3; k++) {
    const c = fish.lit * 0.3;
    const half = 0.24 - k * 0.07;
    fillShape(ctx, body.outline(c - half, c + half, 0.05 + k * 0.03, 0.96 - k * 0.09), css(fish.shine, 0.13));
  }
  drawHead(ctx, body, fish);
  ctx.restore();

  // Skin runs into the tail as tapering tongues, which hides the join.
  const [tx, ty, ta] = body.at(1);
  const reach = body.length * fish.tail;
  for (const v of [-0.8, 0.8, -0.42, 0.42, 0]) {
    const a = ta + v * 0.62 + fish.curl * 0.3;
    const long = reach * (0.3 + 0.22 * Math.abs(v));
    const p = body.pt(0.87 + Math.abs(v) * 0.04, v);
    const e = [tx + Math.cos(a) * long, ty + Math.sin(a) * long];
    ctx.beginPath();
    ctx.moveTo(p[0], p[1]);
    ctx.quadraticCurveTo(...body.pt(0.985, v - 0.42), e[0], e[1]);
    ctx.quadraticCurveTo(...body.pt(0.985, v + 0.42), p[0], p[1]);
    ctx.fillStyle = css(mix(fish.base, fish.flank, 0.1 + Math.abs(v) * 0.25), 0.92);
    ctx.fill();
  }

  // The outline stays open at the tail so the fan grows out of the body.
  ctx.beginPath();
  const rim = [...skin.slice(47), ...skin.slice(0, 43)];
  ctx.moveTo(rim[0][0], rim[0][1]);
  for (const p of rim) ctx.lineTo(p[0], p[1]);
  ctx.strokeStyle = css(fish.flank, 0.75);
  ctx.lineWidth = 2.6;
  ctx.stroke();
  drawDorsal(ctx, body, fish);
}

const RED = [214, 44, 22];
const INK = [26, 28, 42];
const PEARL = [250, 243, 230];

const KOHAKU = {
  base: PEARL, deep: [150, 8, 20], flank: [92, 104, 142], shine: WHITE,
  scaleDark: [112, 74, 92], scaleLight: [255, 250, 240],
  fin: [[250, 238, 226], [226, 238, 244], [132, 142, 170]],
  patches: [
    [0.09, 0, 0.055, 0.52, RED], [0.31, 0.2, 0.105, 0.95, RED], [0.44, -0.5, 0.06, 0.5, RED],
    [0.62, -0.12, 0.085, 0.98, RED], [0.8, 0.2, 0.055, 1, RED],
  ],
};
const GOLD = {
  base: [250, 178, 34], deep: [206, 78, 4], flank: [156, 58, 10], shine: [255, 250, 196],
  scaleDark: [168, 70, 6], scaleLight: [255, 236, 140],
  fin: [[250, 170, 40], [255, 226, 142], [186, 96, 18]],
  patches: [
    [0.09, 0, 0.1, 0.6, [255, 206, 84]], [0.4, 0, 0.24, 0.5, [240, 132, 16]],
    [0.76, 0, 0.16, 0.6, [234, 118, 14]],
  ],
};
const SHOWA = {
  base: INK, deep: [120, 0, 18], flank: [8, 12, 30], shine: [206, 226, 250],
  scaleDark: [6, 8, 20], scaleLight: [190, 206, 230],
  fin: [[44, 46, 66], [206, 218, 232], [30, 34, 54]],
  patches: [
    [0.07, 0.15, 0.06, 0.6, RED], [0.2, -0.75, 0.06, 0.5, PEARL], [0.32, 0.3, 0.075, 0.7, RED],
    [0.45, -0.6, 0.07, 0.62, PEARL], [0.57, 0.35, 0.07, 0.7, RED], [0.71, -0.3, 0.05, 0.8, PEARL],
    [0.86, 0.2, 0.05, 0.9, RED],
  ],
};
const ASAGI = {
  base: [116, 154, 196], deep: [40, 70, 120], flank: [178, 62, 40], shine: [226, 242, 255],
  scaleDark: [36, 60, 108], scaleLight: [214, 232, 248],
  fin: [[226, 116, 70], [244, 206, 180], [150, 66, 50]],
  patches: [[0.08, 0, 0.09, 0.7, [214, 226, 236]], [0.5, 0, 0.3, 0.4, [88, 126, 176]]],
};
const EMBER = {
  base: [240, 96, 30], deep: [170, 20, 10], flank: [136, 26, 20], shine: [255, 222, 170],
  scaleDark: [140, 28, 12], scaleLight: [255, 190, 120],
  fin: [[240, 104, 44], [255, 194, 146], [168, 48, 24]],
  patches: [[0.36, 0, 0.16, 0.6, [220, 54, 20]], [0.72, 0, 0.14, 0.7, [214, 48, 20]]],
};

const FISH = [
  { ...ASAGI, spine: [[1010, 96], [900, 130], [800, 60], [640, 104]], girth: 46, tail: 0.32, curl: 0.3, scale: 13, drop: 60, lean: 1, lit: -1, seed: 71 },
  { ...EMBER, spine: [[846, 742], [880, 640], [1000, 660], [1040, 540]], girth: 44, tail: 0.34, curl: -0.4, scale: 12, drop: 58, lean: -1, lit: 1, seed: 72 },
  { ...SHOWA, spine: [[640, 1206], [480, 1290], [330, 1150], [130, 1190]], girth: 78, tail: 0.3, curl: 0.3, scale: 15, drop: 54, lean: -1, lit: -1, seed: 73 },
  { ...KOHAKU, spine: [[812, 268], [500, 230], [330, 560], [540, 900]], girth: 98, tail: 0.32, curl: -0.55, scale: 17, drop: 62, lean: -1, lit: 1, seed: 74 },
  { ...GOLD, spine: [[986, 1102], [1330, 1130], [1480, 780], [1262, 436]], girth: 98, tail: 0.32, curl: -0.55, scale: 17, drop: 62, lean: -1, lit: 1, seed: 75 },
];

/** Small fry in loose schools: one swept body, a tail and a bright flank each. */
function drawMinnows(ctx) {
  const r = rng(31);
  for (const [cx, cy, dir, n, sx, sy] of [[1112, 172, 2.7, 8, 90, 44], [250, 1010, -0.5, 9, 130, 70], [860, 1190, 3.5, 7, 90, 60],
    [1590, 640, 1.9, 9, 80, 120], [690, 720, 1.2, 6, 60, 90]]) {
    for (let i = 0; i < n; i++) {
      const s = r.range(17, 27);
      const x = cx + (r() * 2 - 1) * sx;
      const y = cy + (r() * 2 - 1) * sy;
      const bend = r.range(-0.5, 0.5);
      const hue = r.pick([[232, 236, 206], [246, 206, 120], [180, 224, 214]]);
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(dir + r.range(-0.3, 0.3));
      const body = (dx, dy, style) => {
        ctx.beginPath();
        ctx.moveTo(s + dx, dy);
        ctx.quadraticCurveTo(s * 0.4 + dx, -s * 0.42 + dy, -s * 0.8 + dx, s * bend * 0.4 + dy);
        ctx.lineTo(-s * 1.35 + dx, s * (bend - 0.26) + dy);
        ctx.lineTo(-s * 1.2 + dx, s * bend * 0.8 + dy);
        ctx.lineTo(-s * 1.4 + dx, s * (bend + 0.3) + dy);
        ctx.lineTo(-s * 0.8 + dx, s * bend * 0.4 + dy);
        ctx.quadraticCurveTo(s * 0.4 + dx, s * 0.42 + dy, s + dx, dy);
        ctx.fillStyle = style;
        ctx.fill();
      };
      body(8, 16, css(NIGHT, 0.4));
      body(0, 0, css(mix(hue, NIGHT, 0.25)));
      ctx.scale(0.8, 0.5);
      body(0, 0, css(hue));
      ctx.restore();
    }
  }
}

// ----------------------------------------------------------------- surface

/** Rings on the water: each is a light crest beside a dark trough, broken here and there. */
function drawRipple(ctx, r, x, y, rad, rings) {
  for (let i = 0; i < rings; i++) {
    const q = rad * Math.pow((i + 1) / rings, 0.85);
    const fade = 1 - (i / rings) * 0.7;
    const wide = 7 * (1 - i / (rings * 1.6));
    for (let k = 0; k < 5; k++) {
      const a = r() * TAU;
      const span = r.range(0.7, 1.7);
      ctx.strokeStyle = css([4, 60, 84], 0.36 * fade);
      ctx.lineWidth = wide;
      ctx.beginPath();
      ctx.ellipse(x, y, q + wide, (q + wide) * 0.86, 0, a, a + span);
      ctx.stroke();
      ctx.strokeStyle = css([214, 250, 244], 0.5 * fade);
      ctx.lineWidth = wide * 0.8;
      ctx.beginPath();
      ctx.ellipse(x, y, q, q * 0.86, 0, a + 0.1, a + span * 0.9);
      ctx.stroke();
    }
  }
}

/** Slivers of sky lying on the surface. */
function drawGlints(ctx) {
  const r = rng(41);
  for (const [cx, cy, sx, sy, n] of [[1330, 110, 330, 100, 46], [160, 720, 170, 200, 40], [1700, 640, 120, 230, 40], [900, 1280, 330, 60, 30]]) {
    for (let i = 0; i < n; i++) {
      const x = cx + (r() + r() - 1) * sx;
      const y = cy + (r() + r() - 1) * sy;
      const len = r.range(18, 78);
      const t = r.range(2.5, 7);
      const c = r.pick([[190, 236, 244], [120, 206, 220], [232, 250, 246], [70, 160, 190]]);
      ctx.fillStyle = css(c, r.range(0.3, 0.62));
      ctx.beginPath();
      ctx.moveTo(x - len, y);
      ctx.quadraticCurveTo(x - len * 0.2, y - t * 2, x + len, y + t * 0.4);
      ctx.quadraticCurveTo(x + len * 0.1, y + t * 1.6, x - len, y);
      ctx.fill();
    }
  }
}

// -------------------------------------------------------------------- pads

const LEAF = {
  green: [[178, 206, 84], [74, 146, 62], [26, 92, 58]],
  deep: [[122, 180, 88], [36, 118, 72], [12, 70, 62]],
  bronze: [[206, 178, 92], [150, 108, 58], [104, 52, 48]],
  lime: [[222, 226, 116], [130, 182, 64], [52, 126, 58]],
};

function drawPad(ctx, seed, x, y, rad, notch, tone) {
  const r = rng(seed);
  const [hi, mid, lo] = LEAF[tone];
  const p1 = r() * TAU;
  const p2 = r() * TAU;
  const rim = (a) => rad * (1 + 0.022 * Math.sin(3 * a + p1) + 0.014 * Math.sin(8 * a + p2));
  const gap = 0.17;
  const at = (a, k) => [x + Math.cos(a) * rim(a) * k, y + Math.sin(a) * rim(a) * k];
  const shape = (dx, dy, k) => {
    ctx.beginPath();
    ctx.moveTo(x + dx, y + dy);
    for (let i = 0; i <= 72; i++) {
      const a = notch + gap + (i / 72) * (TAU - gap * 2);
      const soft = 1 - 0.1 * Math.exp(-1.1 * Math.min(i, 72 - i));
      const p = at(a, k * soft);
      ctx.lineTo(p[0] + dx, p[1] + dy);
    }
    ctx.closePath();
  };
  ctx.fillStyle = css(NIGHT, 0.2);
  for (const [d, k] of [[0.26, 1.02], [0.22, 0.95], [0.08, 1.03]]) {
    shape(rad * d * 0.7, rad * d, k);
    ctx.fill();
  }
  shape(0, 0, 1);
  const g = ctx.createRadialGradient(x, y, rad * 0.04, x, y, rad * 1.02);
  g.addColorStop(0, css(hi));
  g.addColorStop(0.42, css(mix(hi, mid, 0.7)));
  g.addColorStop(0.8, css(mid));
  g.addColorStop(1, css(lo));
  ctx.fillStyle = g;
  ctx.fill();
  ctx.save();
  ctx.clip();
  // One side of every rib is in shade, which makes the leaf look pleated.
  const ribs = 15;
  const step = (TAU - gap * 2) / ribs;
  for (let i = 0; i < ribs; i++) {
    const a = notch + gap + i * step;
    const lit = Math.cos(a - 3.9);
    const wedge = (a0, a1, style) => {
      const p = at(a0, 1.1);
      const q = at((a0 + a1) / 2, 1.14);
      const s = at(a1, 1.1);
      ctx.fillStyle = style;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(p[0], p[1]);
      ctx.quadraticCurveTo(q[0], q[1], s[0], s[1]);
      ctx.fill();
    };
    wedge(a, a + step * 0.5, css(lo, 0.22 - lit * 0.1 + r() * 0.12));
    wedge(a + step * 0.5, a + step, css(hi, 0.12 + lit * 0.1 + r() * 0.12));
  }
  for (let i = 0; i < 16; i++) {
    const a = r() * TAU;
    const p = at(a, r.range(0.35, 0.95));
    const s = rad * r.range(0.03, 0.1);
    fillShape(ctx, blobPoints(r, p[0], p[1], s * 1.5, s, a, 7, 0.2), css(r.pick([hi, lo, lo, [168, 120, 56]]), 0.3));
  }
  ctx.strokeStyle = css(mix(hi, WHITE, 0.25), 0.72);
  ctx.lineCap = 'round';
  for (let i = 1; i < ribs; i++) {
    const a = notch + gap + i * step;
    const m = at(a + 0.03, 0.62);
    const e = at(a, 0.95);
    ctx.lineWidth = rad * 0.018;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.quadraticCurveTo(m[0], m[1], e[0], e[1]);
    ctx.stroke();
    ctx.lineWidth = rad * 0.009;
    ctx.beginPath();
    for (const s of [-1, 1]) {
      const b = at(a + 0.012, 0.6);
      const c = at(a + s * step * 0.36, 0.92);
      ctx.moveTo(b[0], b[1]);
      ctx.quadraticCurveTo(lerp(b[0], c[0], 0.5) + r.range(-3, 3), lerp(b[1], c[1], 0.5), c[0], c[1]);
    }
    ctx.stroke();
  }
  ctx.restore();
  shape(0, 0, 0.985);
  ctx.strokeStyle = css(mix(hi, [196, 92, 60], 0.35), 0.9);
  ctx.lineWidth = rad * 0.028;
  ctx.stroke();
  ctx.fillStyle = css(mix(hi, WHITE, 0.4));
  ctx.beginPath();
  ctx.arc(x, y, rad * 0.045, 0, TAU);
  ctx.fill();
  const drops = Math.round(rad / 26);
  for (let i = 0; i < drops; i++) {
    const p = at(notch + 0.5 + r() * (TAU - 1), r.range(0.25, 0.8));
    drawDrop(ctx, p[0], p[1], r.range(5, 13));
  }
}

function drawDrop(ctx, x, y, s) {
  const dot = (dx, dy, k, style) => {
    ctx.fillStyle = style;
    ctx.beginPath();
    ctx.arc(x + dx * s, y + dy * s, s * k, 0, TAU);
    ctx.fill();
  };
  dot(0.2, 0.26, 1.05, 'rgba(6,46,40,0.5)');
  dot(0, 0, 1, 'rgb(142,206,186)');
  dot(0.16, 0.18, 0.7, 'rgb(206,242,226)');
  dot(-0.34, -0.36, 0.3, 'rgb(255,255,255)');
}

// ---------------------------------------------------------------- blossoms

const BLOOM = {
  pink: { tip: [236, 70, 138], mid: [252, 150, 190], root: [255, 226, 232], line: [176, 30, 98] },
  white: { tip: [255, 255, 250], mid: [255, 246, 226], root: [252, 214, 130], line: [206, 160, 150] },
  plum: { tip: [188, 32, 118], mid: [232, 84, 156], root: [255, 186, 206], line: [112, 12, 84] },
};

function petalPath(ctx, len, wide) {
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.bezierCurveTo(len * 0.22, -wide * 0.9, len * 0.72, -wide * 0.86, len, 0);
  ctx.bezierCurveTo(len * 0.72, wide * 0.86, len * 0.22, wide * 0.9, 0, 0);
}

function drawPetal(ctx, len, wide, hue, shade) {
  petalPath(ctx, len * 1.03, wide * 1.12);
  ctx.fillStyle = css(mix(hue.line, NIGHT, 0.3), 0.26);
  ctx.fill();
  petalPath(ctx, len, wide);
  const g = ctx.createLinearGradient(0, 0, len, 0);
  g.addColorStop(0.1, css(mix(hue.root, hue.line, shade)));
  g.addColorStop(0.55, css(mix(hue.mid, hue.line, shade)));
  g.addColorStop(1, css(mix(hue.tip, hue.line, shade)));
  ctx.fillStyle = g;
  ctx.fill();
  ctx.strokeStyle = css(hue.line, 0.75);
  ctx.lineWidth = Math.max(1.3, len * 0.012);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(len * 0.08, 0);
  ctx.bezierCurveTo(len * 0.3, wide * 0.72, len * 0.72, wide * 0.66, len * 0.96, 0);
  ctx.quadraticCurveTo(len * 0.5, wide * 0.14, len * 0.08, 0);
  ctx.fillStyle = css(hue.line, 0.2);
  ctx.fill();
  ctx.beginPath();
  for (const k of [-0.42, -0.2, 0.04, 0.3]) {
    ctx.moveTo(len * 0.2, wide * k * 0.4);
    ctx.quadraticCurveTo(len * 0.55, wide * k * 1.25, len * 0.86, wide * k * 0.35);
  }
  ctx.strokeStyle = css(hue.line, 0.3);
  ctx.stroke();
}

function drawBloom(ctx, seed, x, y, rad, tone) {
  const r = rng(seed);
  const hue = BLOOM[tone];
  ctx.save();
  ctx.translate(x, y);
  ctx.fillStyle = css(NIGHT, 0.17);
  for (const k of [1.02, 0.9, 0.78]) {
    ctx.beginPath();
    ctx.ellipse(rad * 0.13, rad * 0.2, rad * k, rad * k * 0.94, 0, 0, TAU);
    ctx.fill();
  }
  ctx.scale(1, 0.92);
  const spin = r() * TAU;
  const rings = [[12, 1, 0.23, 0.14], [11, 0.84, 0.22, 0.05], [9, 0.64, 0.19, 0], [7, 0.44, 0.15, -0.02]];
  rings.forEach(([n, len, wide, shade], ring) => {
    for (const odd of [0, 1]) {
      for (let i = odd; i < n; i += 2) {
        const a = spin + ring * 0.27 + (i / n) * TAU + r.range(-0.05, 0.05);
        ctx.save();
        ctx.rotate(a);
        const away = Math.cos(a - 0.9) * 0.08;
        drawPetal(ctx, rad * len * r.range(0.93, 1.05), rad * wide, hue, clamp(shade + away, 0, 1));
        ctx.restore();
      }
    }
  });
  const core = ctx.createRadialGradient(0, 0, 1, 0, 0, rad * 0.24);
  core.addColorStop(0, 'rgb(255,226,96)');
  core.addColorStop(1, 'rgb(232,136,24)');
  ctx.fillStyle = core;
  ctx.beginPath();
  ctx.arc(0, 0, rad * 0.19, 0, TAU);
  ctx.fill();
  for (const [n, k, color] of [[22, 0.29, [246, 158, 28]], [15, 0.2, [255, 206, 60]], [8, 0.1, [255, 240, 150]]]) {
    ctx.strokeStyle = css(mix(color, [150, 60, 0], 0.35));
    ctx.lineWidth = rad * 0.014;
    ctx.fillStyle = css(color);
    for (let i = 0; i < n; i++) {
      const a = (i / n) * TAU + r.range(-0.1, 0.1);
      const d = rad * k * r.range(0.86, 1.1);
      ctx.beginPath();
      ctx.moveTo(Math.cos(a) * d * 0.4, Math.sin(a) * d * 0.4);
      ctx.lineTo(Math.cos(a) * d, Math.sin(a) * d);
      ctx.stroke();
      ctx.beginPath();
      ctx.ellipse(Math.cos(a) * d, Math.sin(a) * d, rad * 0.042, rad * 0.026, a, 0, TAU);
      ctx.fill();
      ctx.stroke();
    }
  }
  ctx.restore();
}

function drawBud(ctx, x, y, rad, rot, tone) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rot);
  const hue = BLOOM[tone];
  const sepal = { tip: [92, 132, 60], mid: [120, 164, 78], root: [70, 116, 62], line: [30, 72, 46] };
  for (const [a, h, k] of [[-0.34, hue, 0.9], [0.34, hue, 0.9], [0, hue, 1], [-0.5, sepal, 0.72], [0.5, sepal, 0.72]]) {
    ctx.save();
    ctx.rotate(a);
    drawPetal(ctx, rad * k, rad * 0.3, h, 0);
    ctx.restore();
  }
  ctx.restore();
}

function drawLoosePetals(ctx) {
  const r = rng(61);
  for (const [x, y, s, a, tone] of [[900, 486, 46, 0.6, 'pink'], [716, 566, 40, 2.4, 'pink'], [1130, 846, 38, 4.1, 'white'],
    [214, 868, 44, 5.4, 'pink'], [806, 1010, 34, 1.4, 'plum'], [1560, 470, 42, 3.3, 'pink'], [708, 1310, 36, 0.2, 'pink'], [1210, 60, 36, 2.9, 'plum']]) {
    drawRipple(ctx, r, x + s * 0.3, y + 4, s * 1.7, 3);
    ctx.save();
    ctx.translate(x + 6, y + 10);
    ctx.rotate(a);
    petalPath(ctx, s, s * 0.46);
    ctx.fillStyle = css(NIGHT, 0.4);
    ctx.fill();
    ctx.restore();
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(a);
    drawPetal(ctx, s, s * 0.46, BLOOM[tone], 0);
    ctx.restore();
  }
}

// --------------------------------------------------------------- dragonfly

function drawDragonfly(ctx, x, y, size, rot) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rot);
  ctx.scale(size / 100, size / 100);
  for (const [shift, alpha] of [[9, 0], [0, 1]]) {
    for (const side of [-1, 1]) {
      for (const [px, a, len, wide] of [[-6, 1.42, 92, 15], [-20, 1.86, 84, 19]]) {
        ctx.save();
        ctx.translate(px + shift, shift);
        ctx.rotate(side * a);
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.bezierCurveTo(len * 0.3, -wide, len * 0.92, -wide, len, 0);
        ctx.bezierCurveTo(len * 0.9, wide * 0.7, len * 0.3, wide * 0.5, 0, 0);
        ctx.fillStyle = alpha ? 'rgba(206,240,250,0.8)' : css(NIGHT, 0.3);
        ctx.fill();
        if (alpha) {
          ctx.strokeStyle = 'rgba(30,70,120,0.85)';
          ctx.lineWidth = 1.6;
          ctx.stroke();
          ctx.beginPath();
          ctx.moveTo(4, 0);
          ctx.lineTo(len * 0.94, -1);
          for (let i = 1; i < 6; i++) {
            ctx.moveTo(len * i * 0.15, -wide * 0.62);
            ctx.lineTo(len * (i * 0.15 + 0.05), wide * 0.42);
          }
          ctx.lineWidth = 1;
          ctx.stroke();
          ctx.fillStyle = 'rgb(24,52,104)';
          ctx.fillRect(len * 0.8, -wide * 0.62, 10, 4);
        }
        ctx.restore();
      }
    }
  }
  for (let i = 0; i < 9; i++) {
    ctx.fillStyle = i % 2 ? 'rgb(20,72,168)' : 'rgb(44,150,226)';
    ctx.beginPath();
    ctx.ellipse(-30 - i * 10.5, 0, 6.6, 4.6 - i * 0.18, 0, 0, TAU);
    ctx.fill();
  }
  for (const [ex, ey, rx, ry, c] of [[-12, 0, 17, 9.5, 'rgb(24,96,190)'], [-10, -3, 12, 3.4, 'rgb(112,206,246)'],
    [9, 0, 7, 8, 'rgb(18,48,110)'], [11, -5.4, 5.4, 5, 'rgb(40,186,170)'], [11, 5.4, 5.4, 5, 'rgb(40,186,170)']]) {
    ctx.fillStyle = c;
    ctx.beginPath();
    ctx.ellipse(ex, ey, rx, ry, 0, 0, TAU);
    ctx.fill();
  }
  ctx.restore();
}

// ----------------------------------------------------------------- picture

const PADS = [
  // seed, x, y, radius, notch angle, tone
  [101, 372, 88, 118, 1.0, 'lime'], [102, 60, 470, 122, 5.6, 'deep'], [103, 150, 210, 214, 0.7, 'green'],
  [104, 1690, 420, 92, 2.6, 'bronze'], [105, 1640, 170, 188, 3.9, 'deep'], [106, 1440, 60, 82, 1.7, 'lime'],
  [107, 1290, 1290, 116, 4.5, 'bronze'], [108, 1712, 900, 128, 3.5, 'lime'], [109, 1560, 1150, 226, 3.9, 'green'],
  [110, 60, 960, 74, 0.3, 'bronze'], [111, 1010, 1330, 66, 5.0, 'lime'],
];

/**
 * Paints the whole picture. The same size always gives the same pixels.
 * @param {CanvasRenderingContext2D} ctx
 * @param {number} w canvas width in pixels
 * @param {number} h canvas height in pixels (w * 3 / 4)
 */
function draw(ctx, w, h) {
  ctx.save();
  ctx.scale(w / W, h / H);
  ctx.lineJoin = 'round';
  drawBed(ctx);
  drawWater(ctx);
  drawLightNet(ctx, 21, 84, [150, 240, 214], 0.36);
  const r = rng(51);
  drawMinnows(ctx);
  // Rings from the two leaders lie behind their faces, which must stay clear.
  drawRipple(ctx, r, 838, 268, 200, 6);
  drawRipple(ctx, r, 968, 1104, 180, 6);
  for (const fish of FISH) drawKoi(ctx, fish);
  drawLightNet(ctx, 22, 130, [224, 255, 240], 0.06);
  drawGlints(ctx);
  drawRipple(ctx, r, 1140, 640, 104, 4);
  for (const pad of PADS) drawPad(ctx, ...pad);
  drawLoosePetals(ctx);
  drawBloom(ctx, 201, 214, 236, 150, 'pink');
  drawBloom(ctx, 202, 1600, 1120, 164, 'pink');
  drawBloom(ctx, 203, 1700, 130, 112, 'white');
  drawBloom(ctx, 204, 1400, 1290, 76, 'plum');
  drawBud(ctx, 410, 120, 86, -0.5, 'pink');
  drawBud(ctx, 1730, 880, 80, -2.2, 'plum');
  drawDragonfly(ctx, 1562, 238, 116, -2.3);
  ctx.restore();
}

export default {
  id: 'koi',
  title: 'Koi pond',
  draw,
};
