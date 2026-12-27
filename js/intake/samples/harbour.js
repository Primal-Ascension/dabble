/**
 * "Harbour Town": an original sample picture, painted with Canvas 2D calls only.
 *
 * Everything is laid out on an 1800x1350 reference sheet and scaled to fit. Light comes from a low
 * sun on the left, so left sides go warm and right sides go violet: that one rule keeps the many
 * bright colours in harmony. Water and foliage are built from separate dabs of colour, because
 * distinct dabs give the segmenter real edges to follow at the 10,000-piece level.
 */

const W = 1800, H = 1350;
const HORIZON = 612, QUAY_X = 716, QUAY_TOP = 905, QUAY_WATER = 962;
const SUN = { x: 452, y: 520 };

const hex = (s) => [1, 3, 5].map((i) => parseInt(s.slice(i, i + 2), 16));
const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const css = (c, a = 1) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${a})`;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

const GOLD = hex('#ffd98a'), VIOLET = hex('#4b2f6b'), DEEP = hex('#16405c'), INDIGO = hex('#2c2f66'), CREAM = hex('#fff1d6');
const WALLS = ['#e4573d', '#f3b03c', '#f8e4be', '#e98b86', '#4f9fae', '#f6cf5f', '#d9763f', '#8fc0a0',
  '#fdf0dc', '#c9476a', '#7fa9d6', '#f2a071', '#b592c9'].map(hex);
const SHUTTERS = ['#2d6a5d', '#2b5f8a', '#7b3b2c', '#3f8f8b', '#a8324a', '#4e5a2c'].map(hex);
const ROOFS = ['#c9552f', '#b8452c', '#d86f3c', '#a93f33', '#cf6440'].map(hex);
const SKY = [[0, '#2c4a86'], [0.2, '#5670ad'], [0.42, '#a583b6'], [0.62, '#e78f8f'], [0.8, '#fbb16c'], [1, '#ffdc8e']]
  .map(([t, c]) => [t, hex(c)]);

/** mulberry32: small seeded generator, so the picture is the same every time. */
function makeRng(seed) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return { next, range: (lo, hi) => lo + (hi - lo) * next(), pick: (l) => l[Math.floor(next() * l.length)], chance: (p) => next() < p };
}

/** Sky colour at a point, shared by the sky itself and by the water that mirrors it. */
function skyAt(x, y) {
  const t = clamp(y / HORIZON, 0, 1);
  let i = 1;
  while (i < SKY.length - 1 && SKY[i][0] < t) i++;
  const [t0, c0] = SKY[i - 1], [t1, c1] = SKY[i];
  const c = mix(c0, c1, (t - t0) / (t1 - t0));
  const d = Math.hypot(x - SUN.x, (y - SUN.y) * 1.3);
  return mix(c, hex('#ffe9a8'), 0.75 * Math.exp(-d / 170));
}

const hillY = (x) => 300 + 0.00026 * (x - 1420) ** 2 + (x < 900 ? ((900 - x) / 380) ** 2 * 165 : 0);

function poly(ctx, pts, fill) {
  ctx.beginPath();
  ctx.moveTo(pts[0], pts[1]);
  for (let i = 2; i < pts.length; i += 2) ctx.lineTo(pts[i], pts[i + 1]);
  ctx.closePath();
  if (fill) { ctx.fillStyle = fill; ctx.fill(); }
}
function line(ctx, pts, color, width) {
  ctx.beginPath();
  ctx.moveTo(pts[0], pts[1]);
  for (let i = 2; i < pts.length; i += 2) ctx.lineTo(pts[i], pts[i + 1]);
  ctx.strokeStyle = color; ctx.lineWidth = width; ctx.stroke();
}
function rect(ctx, x, y, w, h, fill) { ctx.fillStyle = fill; ctx.fillRect(x, y, w, h); }
function oval(ctx, x, y, rx, ry, fill, rot = 0) {
  ctx.beginPath(); ctx.ellipse(x, y, rx, ry, rot, 0, 6.2832); ctx.fillStyle = fill; ctx.fill();
}
/** A pointed horizontal dab: the basic mark for sky, ripples and reflections. */
function lens(ctx, x, y, l, t, fill) {
  ctx.beginPath();
  ctx.moveTo(x - l, y);
  ctx.quadraticCurveTo(x, y - t * 2, x + l, y);
  ctx.quadraticCurveTo(x, y + t * 2, x - l, y);
  ctx.fillStyle = fill; ctx.fill();
}
function grad(ctx, x0, y0, x1, y1, stops) {
  const g = ctx.createLinearGradient(x0, y0, x1, y1);
  stops.forEach(([t, c]) => g.addColorStop(t, c));
  return g;
}

function paintSky(ctx, R) {
  rect(ctx, 0, 0, W, HORIZON + 4, grad(ctx, 0, 0, 0, HORIZON, SKY.map(([t, c]) => [t, css(c)])));
  for (let i = 0; i < 720; i++) {
    const x = R.range(-40, W + 40), y = R.range(-5, HORIZON);
    if (x > 800 && y > hillY(x) + 14) continue; // behind the hill
    const c = skyAt(x, clamp(y + R.range(-46, 46), 0, HORIZON));
    lens(ctx, x, y + (x - SUN.x) * 0.012, R.range(40, 150), R.range(3, 9), css(c, 0.5));
  }
  const g = ctx.createRadialGradient(SUN.x, SUN.y, 10, SUN.x, SUN.y, 420);
  g.addColorStop(0, 'rgba(255,244,190,.95)'); g.addColorStop(0.16, 'rgba(255,222,130,.6)');
  g.addColorStop(0.5, 'rgba(255,180,110,.22)'); g.addColorStop(1, 'rgba(255,170,110,0)');
  rect(ctx, 0, 0, 900, HORIZON, g);
  // Long lit streaks near the horizon, then the heaped clouds above them.
  for (let i = 0; i < 26; i++) {
    const y = R.range(330, 590), x = R.range(-60, 1100);
    lens(ctx, x, y, R.range(90, 260), R.range(3, 9), css(mix(hex('#c46a8c'), hex('#ff9d6b'), R.next()), 0.55));
    lens(ctx, x - 20, y + 5, R.range(70, 170), R.range(1.5, 4), css(hex('#ffe6a6'), 0.8));
  }
  oval(ctx, SUN.x, SUN.y, 47, 47, '#ffeeb0');
  oval(ctx, SUN.x, SUN.y, 38, 38, '#fffbe2');
  lens(ctx, SUN.x + 30, SUN.y + 22, 120, 4, css(hex('#f79a66'), 0.9));
  lens(ctx, SUN.x - 40, SUN.y + 36, 150, 4, css(hex('#e8807c'), 0.85));
  cloud(ctx, R, 245, 235, 300, 92);
  cloud(ctx, R, 905, 128, 330, 84);
  cloud(ctx, R, 700, 330, 210, 52);
  cloud(ctx, R, 1690, 150, 250, 84);
  cloud(ctx, R, 60, 420, 170, 42);
}

/**
 * A flat-bottomed heap of puffs. Each tone is laid over the whole heap before the next, so the puffs
 * merge into one lit mass instead of reading as separate balls.
 */
function cloud(ctx, R, cx, cy, rx, ry) {
  const puffs = [], side = SUN.x < cx ? -1 : 1;
  for (let i = 0; i < 34; i++) {
    const u = -1 + (2 * (i + R.next())) / 34, crown = Math.sqrt(1 - u * u) * (0.62 + 0.38 * Math.sin(u * 5 + cx));
    const v = crown * (i % 2 ? 1 : R.range(0.1, 0.8));
    puffs.push([cx + u * rx, cy - v * ry, ry * R.range(0.24, 0.42) * (1.15 - Math.abs(u) * 0.6), v]);
  }
  const tones = [['#7466a4', '#a87bac', 0, 1], ['#a87aa6', '#e2939a', 0.2, 0.84], ['#d98a98', '#f8b48e', 0.36, 0.64], ['#f3a88c', '#ffdf9e', 0.5, 0.42]];
  for (const [low, high, shift, size] of tones) {
    for (const [x, y, r, v] of puffs) {
      if (size < 0.5 && v < 0.3) continue;
      oval(ctx, x + side * r * shift * 0.9, y - r * shift * 0.55 + (1 - size) * 2, r * 1.45 * size, r * size, css(mix(hex(low), hex(high), clamp(v * 1.1, 0, 1))));
    }
  }
  for (let i = 0; i < 18; i++) {
    const x = cx + R.range(-1.05, 1.05) * rx;
    lens(ctx, x, cy + R.range(0.08, 0.4) * ry, R.range(40, 120), R.range(3, 8), css(R.pick([hex('#7a68a8'), hex('#a877a6'), hex('#ffc08a'), hex('#e58d92')]), 0.85));
  }
}

function paintDistance(ctx, R) {
  const ridge = (y0, amp, seed, top, bottom, x1) => {
    const pts = [-10, HORIZON + 6];
    for (let x = -10; x <= x1; x += 18) {
      const fade = clamp((x1 - x) / 260, 0, 1);
      pts.push(x, HORIZON - (y0 + amp * (Math.sin(x * 0.011 + seed) + 0.5 * Math.sin(x * 0.031 + seed * 2))) * fade);
    }
    pts.push(x1, HORIZON + 6);
    poly(ctx, pts, grad(ctx, 0, HORIZON - y0 - amp, 0, HORIZON, [[0, top], [1, bottom]]));
    ctx.save(); ctx.clip();
    for (let i = 0; i < 60; i++) {
      const x = R.range(0, x1), y = HORIZON - R.range(0, y0 + amp);
      poly(ctx, [x, y, x + R.range(20, 60), y + R.range(8, 24), x - R.range(5, 30), y + R.range(14, 30)],
        css(R.pick([hex('#f7a77d'), hex('#6d5a94'), hex('#b0709a')]), 0.25));
    }
    ctx.restore();
  };
  ridge(74, 24, 2.1, '#b57ba6', '#f0a288', 900);
  ridge(38, 16, 4.4, '#7d5f97', '#c47a92', 740);
}

/** Loose leaf dabs in a mound, lit from upper left. */
function foliage(ctx, R, cx, cy, rx, ry, n, dark, light, size) {
  oval(ctx, cx, cy, rx * 0.92, ry * 0.92, css(dark));
  for (let i = 0; i < n; i++) {
    const a = R.range(0, 6.283), d = Math.sqrt(R.next());
    const u = Math.cos(a) * d, v = Math.sin(a) * d;
    const lit = clamp(0.45 - u * 0.4 - v * 0.55 + R.range(-0.25, 0.25), 0, 1);
    oval(ctx, cx + u * rx, cy + v * ry, size * R.range(0.7, 1.4), size * R.range(0.45, 0.8), css(mix(dark, light, lit)), R.range(-0.9, 0.5));
  }
}
const GREENS = [[hex('#1f4a45'), hex('#a9b64a')], [hex('#28513a'), hex('#d0b44c')], [hex('#2c4d55'), hex('#86a865')], [hex('#3b4a35'), hex('#e0a848')]];
const BLOOM = [hex('#8a1f5a'), hex('#ff7fa8')];

function cypress(ctx, R, x, base, h) {
  const w = h * 0.13;
  ctx.beginPath(); ctx.moveTo(x, base - h);
  ctx.bezierCurveTo(x + w * 1.3, base - h * 0.55, x + w * 1.3, base - h * 0.1, x, base);
  ctx.bezierCurveTo(x - w * 1.3, base - h * 0.1, x - w * 1.3, base - h * 0.55, x, base - h);
  ctx.fillStyle = grad(ctx, x - w, 0, x + w, 0, [[0, '#8f9a45'], [0.4, '#2f5a48'], [1, '#17323f']]); ctx.fill();
  for (let i = 0; i < 14; i++) {
    const t = R.range(0.12, 0.92), u = R.range(-0.75, 0.7) * Math.sin(t * 3.1);
    oval(ctx, x + u * w, base - h * (1 - t), w * 0.16, h * 0.045, css(mix(hex('#c4b252'), hex('#1b3b42'), clamp(u + 0.6, 0, 1)), 0.8), 0.1);
  }
}

function pine(ctx, R, x, base, h) {
  line(ctx, [x, base, x + h * 0.05, base - h * 0.5, x - h * 0.02, base - h * 0.8], '#5b3340', h * 0.055);
  line(ctx, [x + h * 0.04, base - h * 0.45, x + h * 0.24, base - h * 0.76], '#5b3340', h * 0.035);
  foliage(ctx, R, x + h * 0.22, base - h * 0.78, h * 0.27, h * 0.11, 40, GREENS[0][0], GREENS[0][1], h * 0.05);
  foliage(ctx, R, x - h * 0.08, base - h * 0.9, h * 0.38, h * 0.15, 70, GREENS[0][0], GREENS[1][1], h * 0.05);
}

function paintHill(ctx, R, boxes) {
  const pts = [470, 706];
  for (let x = 490; x <= W + 20; x += 15) pts.push(x, hillY(x) + 5 * Math.sin(x * 0.07) + R.range(-3, 3));
  pts.push(W + 20, QUAY_WATER, QUAY_X, QUAY_WATER, 640, 860, 540, 760);
  poly(ctx, pts, grad(ctx, 520, 300, 1700, 900, [[0, '#d6a34e'], [0.35, '#7d8a48'], [0.7, '#3f6a52'], [1, '#2b4b56']]));
  ctx.save(); ctx.clip();
  for (let i = 0; i < 620; i++) {
    const x = R.range(500, W), y = hillY(x) + R.next() ** 1.3 * 380;
    if (covered(boxes, x, y, -1)) continue;
    const g = R.pick(GREENS);
    oval(ctx, x, y, R.range(8, 24), R.range(4, 10), css(mix(g[0], g[1], clamp(R.range(0.1, 1) - (x - 900) / 2600, 0, 1)), 0.8), -0.25);
  }
  // Terrace walls catch the light in thin warm lines, with olive trees planted between them.
  for (let k = 0; k < 7; k++) {
    const p = [];
    const terrace = (x) => hillY(x) + 26 + k * (30 + 9 * Math.sin(x * 0.006)) + 6 * Math.sin(x * 0.021 + k * 2);
    for (let x = 540; x <= W; x += 24) p.push(x, terrace(x));
    line(ctx, p, css(hex('#5a4258'), 0.7), 7);
    line(ctx, p.map((v, i) => (i % 2 ? v - 3 : v)), css(hex('#f7c97c'), 0.9), 3.4);
    for (let x = 560 + R.range(0, 20); x < 1300; x += R.range(26, 46)) {
      const y = terrace(x), g = R.pick(GREENS), t = R.range(9, 14);
      if (covered(boxes, x, y - 20, -1)) continue;
      oval(ctx, x + 9, y - 1, t * 1.2, 4, css(hex('#27405a'), 0.55));
      line(ctx, [x, y, x + 2, y - 11], '#6a4048', 3);
      foliage(ctx, R, x + 1, y - 15, t, t * 0.8, 11, g[0], mix(g[1], hex('#ffd070'), 0.25), 4.2);
    }
  }
  // Sunlit meadow and vines on the open slope below the terraces.
  for (let i = 0; i < 260; i++) {
    const y = R.range(560, 900), x = R.range(500, 960), lit = clamp(1.15 - (x - 500) / 420 + R.range(-0.3, 0.3), 0, 1);
    lens(ctx, x, y, R.range(10, 34), R.range(2, 6), css(mix(R.pick([hex('#3f6b4d'), hex('#5a7a48')]), R.pick([hex('#f0c25a'), hex('#c9b04c')]), lit), 0.75));
  }
  for (let i = 0; i < 34; i++) {
    const y = R.range(690, 890), x0 = 520 + (y - 690) * 0.95, x = R.range(x0 + 20, 800);
    foliage(ctx, R, x, y, R.range(12, 24), R.range(9, 17), 20, ...(R.chance(0.26) ? BLOOM : R.pick(GREENS)), 5.5);
  }
  ctx.restore();
  for (const [x, h] of [[572, 88], [636, 104], [716, 96], [1690, 120], [1768, 105]]) pine(ctx, R, x, hillY(x) + 14, h);
  for (let x = 800; x < 1240; x += R.range(26, 52)) foliage(ctx, R, x, hillY(x) + 2, R.range(13, 22), R.range(10, 17), 22, ...R.pick(GREENS), 5);
  for (const [x, h] of [[1196, 92], [1222, 118], [1246, 84], [1545, 118], [1572, 92], [1600, 126]]) cypress(ctx, R, x, hillY(x) + 16, h);
}

/** Rocks where the headland meets the sea, left of the quay. */
function paintRocks(ctx, R) {
  for (let i = 0; i < 95; i++) {
    const t = i / 94, x = 474 + t * 262 + R.range(-26, 26), y = 704 + t * 246 + R.range(-26, 12);
    const s = R.range(12, 26) * (0.7 + t * 0.7);
    const top = mix(hex('#f0b37a'), hex('#a8707c'), R.next());
    poly(ctx, [x - s, y + s * 0.5, x - s * 0.7, y - s * 0.4, x, y - s * 0.75, x + s * 0.8, y - s * 0.3, x + s, y + s * 0.5], css(mix(top, VIOLET, 0.6)));
    poly(ctx, [x - s, y + s * 0.5, x - s * 0.7, y - s * 0.4, x, y - s * 0.75, x + s * 0.05, y + s * 0.4], css(top));
  }
}

function paintWindow(ctx, R, x, y, w, h, shutter, lit) {
  rect(ctx, x - w * 0.14, y - h * 0.1, w * 1.28, h * 1.2, css(CREAM, 0.9));
  const glass = lit ? ['#fff0a0', '#f79a3c'] : R.chance(0.35) ? ['#f3a77c', '#8a5a86'] : ['#5b7597', '#26304f'];
  rect(ctx, x, y, w, h, glass[1]); rect(ctx, x, y, w, h * 0.5, glass[0]); rect(ctx, x, y + h * 0.5, w, h * 0.2, css(mix(hex(glass[0]), hex(glass[1]), 0.5)));
  rect(ctx, x + w * 0.45, y, w * 0.1, h, css(CREAM)); rect(ctx, x, y + h * 0.42, w, h * 0.07, css(CREAM));
  if (shutter) {
    const sw = w * 0.5;
    for (const [sx, c] of [[x - sw - w * 0.08, mix(shutter, GOLD, 0.28)], [x + w * 1.08, mix(shutter, VIOLET, 0.18)]]) {
      rect(ctx, sx, y - h * 0.05, sw, h * 1.1, css(c));
      if (w > 7) for (let k = 1; k < 5; k++) rect(ctx, sx + sw * 0.15, y + h * (k * 0.2 - 0.03), sw * 0.7, h * 0.05, css(mix(c, VIOLET, 0.5), 0.8));
    }
  }
  rect(ctx, x - w * 0.2, y + h * 1.08, w * 1.4, h * 0.09, css(mix(CREAM, VIOLET, 0.12)));
  rect(ctx, x - w * 0.1, y + h * 1.17, w * 1.4, h * 0.08, css(VIOLET, 0.35));
}

function flowerBox(ctx, R, x, y, w, s) {
  rect(ctx, x, y, w, 6 * s, '#8c4a30');
  const c = R.pick(['#e2264d', '#ff5c8a', '#ff8a2b', '#fff0f0']);
  for (let i = 0; i < w / (3 * s); i++) oval(ctx, x + R.next() * w, y - R.range(-3, 6) * s, 2.8 * s, 2.3 * s, R.chance(0.4) ? '#4d7a3a' : c);
}

/** Roof tiles: rows of short strokes in three tones, clipped to the current path. */
function tiles(ctx, R, x0, y0, x1, y1, s, col) {
  ctx.save(); ctx.clip();
  const rh = 6.5 * Math.max(s, 0.6), tw = 9 * Math.max(s, 0.6);
  for (let y = y0; y < y1; y += rh) {
    for (let x = x0 + (Math.round((y - y0) / rh) % 2) * tw * 0.5; x < x1; x += tw) {
      const c = mix(col, R.chance(0.5) ? hex('#ffb866') : hex('#6b2440'), R.range(0, 0.45));
      rect(ctx, x, y, tw * 0.8, rh * 0.7, css(c, 0.75));
    }
  }
  ctx.restore();
}

function paintHouse(ctx, R, o, boxes) {
  const { x, base, w, h, s, col, roof, type, front, haze } = o;
  const top = base - h, dx = w * 0.2, dy = -8 * s, rh = o.rh, over = 6 * s, right = x + w;
  poly(ctx, [right, top + 6 * s, right + dx + 34 * s, top + 34 * s, right + dx + 34 * s, base, right, base], css(VIOLET, 0.42));
  // Shaded side wall, mostly covered by the next house along.
  poly(ctx, [right, base, right + dx, base + dy, right + dx, top + dy, right, top], css(mix(col, VIOLET, 0.52)));
  if (type !== 'flat' && R.chance(0.75)) {
    const cx = x + w * R.range(0.2, 0.75), cw = 13 * s, ct = top - rh - 14 * s;
    rect(ctx, cx, ct, cw, rh + 14 * s, css(mix(col, hex('#8a4a48'), 0.45)));
    rect(ctx, cx, ct, cw * 0.35, rh + 14 * s, css(GOLD, 0.6));
    rect(ctx, cx - 2 * s, ct - 4 * s, cw + 4 * s, 5 * s, '#a8482f');
  }
  const mid = x + w / 2;
  if (type === 'gable') {
    poly(ctx, [mid, top - rh, mid + dx, top - rh + dy, right + dx + over, top + dy + 3 * s, right + over, top + 3 * s], css(mix(roof, VIOLET, 0.32)));
    tiles(ctx, R, mid, top - rh + dy, right + dx + over, top + 4 * s, s, mix(roof, VIOLET, 0.32));
    poly(ctx, [x, base, x, top, mid, top - rh, right, top, right, base]);
  } else poly(ctx, [x, base, x, top, right, top, right, base]);
  ctx.fillStyle = grad(ctx, x, 0, right, 0, [[0, css(mix(col, GOLD, 0.5))], [0.3, css(col)], [1, css(mix(col, VIOLET, 0.3))]]);
  ctx.fill();
  ctx.save(); ctx.clip();
  for (let i = 0; i < 7; i++) {
    const px = x + R.next() * w, py = top + R.next() * h, light = R.chance(0.5);
    if (i < 4) rect(ctx, px, py, R.range(4, 9) * s, R.range(14, 46) * s, css(light ? mix(col, CREAM, 0.45) : mix(col, VIOLET, 0.4), 0.22));
    else for (let b = 0; b < 7; b++) rect(ctx, px + ((b % 3) * 9 + (b > 2 && b < 6 ? 4 : 0)) * s, py + Math.floor(b / 3) * 5 * s, 7.5 * s, 3.6 * s, css(light ? mix(col, CREAM, 0.5) : mix(col, hex('#8a3a3a'), 0.55), 0.7));
  }
  rect(ctx, x, top, w, h, grad(ctx, 0, top, 0, base, [[0, css(VIOLET, 0.24)], [0.14, css(VIOLET, 0)], [0.6, css(VIOLET, 0)], [1, css(VIOLET, 0.34)]]));
  ctx.restore();

  const ground = front ? 58 * s : 0, fh = 47 * s;
  const cols = Math.max(1, Math.round(w / (43 * s))), floors = Math.max(1, Math.floor((h - ground) / fh));
  const cw = w / cols, fhh = (h - ground) / floors;
  const ww = 13.5 * s, wh = 23 * s, shutter = R.chance(0.85) ? R.pick(SHUTTERS) : null;
  if (type === 'gable' && rh > 26 * s) oval(ctx, mid, top - rh * 0.32, 5.5 * s, 6.5 * s, '#2f3558');
  for (let f = 0; f < floors; f++) {
    const balcony = front && f < floors - 1 && R.chance(0.3);
    for (let c = 0; c < cols; c++) {
      const wx = x + cw * (c + 0.5) - ww / 2, wy = top + fhh * f + (fhh - wh) * 0.45;
      if (covered(boxes, wx - ww, wy, o.r) && covered(boxes, wx + ww * 2, wy, o.r)) continue;
      paintWindow(ctx, R, wx, wy, ww, wh, shutter, R.chance(0.26));
      if (!balcony && R.chance(0.32)) flowerBox(ctx, R, wx - 4 * s, wy + wh + 1 * s, ww + 8 * s, s);
    }
    if (balcony) {
      const by = top + fhh * (f + 1) - 4 * s, bx = x + 5 * s, bw = w - 10 * s;
      rect(ctx, bx, by, bw, 5 * s, css(mix(CREAM, VIOLET, 0.15))); rect(ctx, bx, by + 5 * s, bw, 6 * s, css(VIOLET, 0.4));
      for (let k = 0; k <= bw; k += 5 * s) rect(ctx, bx + k, by - 15 * s, 1.3 * s, 15 * s, '#2f2b45');
      rect(ctx, bx, by - 16 * s, bw, 2 * s, '#2f2b45');
      for (let k = 0; k < 3; k++) foliage(ctx, R, bx + bw * R.next(), by - 6 * s, 9 * s, 7 * s, 12, ...(R.chance(0.5) ? BLOOM : GREENS[0]), 3 * s);
    }
  }
  if (type === 'gable') {
    line(ctx, [x - over, top + 3 * s, mid, top - rh - 1 * s, right + over, top + 3 * s], css(roof), 7 * s);
    line(ctx, [x - over, top, mid, top - rh - 4 * s], '#ffc873', 2.6 * s);
  } else if (type === 'hip') {
    poly(ctx, [x - over, top + 4 * s, x + w * 0.1, top - rh, right - w * 0.06, top - rh, right + over, top + 4 * s],
      grad(ctx, x, 0, right, 0, [[0, css(mix(roof, hex('#ffbe6a'), 0.55))], [0.45, css(roof)], [1, css(mix(roof, VIOLET, 0.4))]]));
    tiles(ctx, R, x - over, top - rh, right + over, top + 4 * s, s, roof);
    line(ctx, [x + w * 0.1, top - rh, right - w * 0.06, top - rh], '#ffcf86', 3 * s);
    rect(ctx, x - over, top + 3 * s, w + over * 2, 3.5 * s, css(mix(roof, VIOLET, 0.55)));
  } else {
    rect(ctx, x - 3 * s, top - 7 * s, w + 6 * s, 10 * s, css(mix(col, CREAM, 0.6)));
    rect(ctx, x - 3 * s, top + 3 * s, w + 6 * s, 3 * s, css(VIOLET, 0.4));
    const n = 3 + Math.floor(R.next() * 3);
    if (R.chance(0.5)) {
      line(ctx, [x + 4 * s, top - 34 * s, mid, top - 29 * s, right - 4 * s, top - 34 * s], '#4a3a55', 1.4 * s);
      rect(ctx, x + 3 * s, top - 36 * s, 2.5 * s, 30 * s, '#5b4050'); rect(ctx, right - 5 * s, top - 36 * s, 2.5 * s, 30 * s, '#5b4050');
      for (let i = 0; i < n + 1; i++) rect(ctx, x + 9 * s + i * (w - 18 * s) / (n + 1), top - 31 * s, (w / (n + 1)) * 0.62, R.range(13, 21) * s, R.pick(['#fff6e6', '#ff7f6a', '#6fb4d8', '#ffd76a', '#f3a3b8']));
    } else for (let i = 0; i < n; i++) foliage(ctx, R, x + w * (i + 0.5) / n, top - 14 * s, 12 * s, 10 * s, 16, ...(R.chance(0.4) ? BLOOM : R.pick(GREENS)), 3.5 * s);
  }
  if (front) paintGroundFloor(ctx, R, x, base, w, ground);
  if (haze > 0) poly(ctx, [x, base, x, top, right, top, right, base], css(hex('#f0a080'), haze));
}

function paintGroundFloor(ctx, R, x, base, w, g) {
  rect(ctx, x, base - 13, w, 13, 'rgba(92,62,92,.6)');
  const n = Math.max(2, Math.round(w / 48)), cw = w / n;
  for (let i = 0; i < n; i++) {
    const cx = x + cw * (i + 0.5), dw = 13, lit = R.chance(0.55), door = R.pick(SHUTTERS);
    ctx.beginPath(); ctx.moveTo(cx - dw - 4, base); ctx.lineTo(cx - dw - 4, base - 30); ctx.arc(cx, base - 30, dw + 4, Math.PI, 0); ctx.lineTo(cx + dw + 4, base);
    ctx.fillStyle = '#f6dcb4'; ctx.fill();
    ctx.beginPath(); ctx.moveTo(cx - dw, base); ctx.lineTo(cx - dw, base - 30); ctx.arc(cx, base - 30, dw, Math.PI, 0); ctx.lineTo(cx + dw, base);
    ctx.fillStyle = lit ? grad(ctx, 0, base - 44, 0, base, [[0, '#fff2a8'], [1, '#f08a34']]) : css(mix(door, VIOLET, 0.15)); ctx.fill();
    line(ctx, [cx, base, cx, base - 42], css(VIOLET, 0.6), 1.8);
    if (!lit) line(ctx, [cx - dw, base - 28, cx + dw, base - 28], css(GOLD, 0.7), 1.8);
  }
  if (R.chance(0.62)) {
    const c = R.pick(['#e0383e', '#1f8a8c', '#f09a1f', '#2f62a8', '#d8447c']), y = base - g + 4, k = Math.round(w / 12), sw = (w - 8) / k;
    for (let i = 0; i < k; i++) {
      const x0 = x + 4 + i * sw;
      poly(ctx, [x0 + 2, y, x0 + sw + 2, y, x0 + sw - 2, y + 20, x0 - 2, y + 20], i % 2 ? '#fff3dc' : c);
      ctx.beginPath(); ctx.arc(x0 + sw / 2 - 2, y + 20, sw / 2, 0, Math.PI); ctx.fill();
    }
    rect(ctx, x + 2, y + 25, w - 8, 7, css(VIOLET, 0.3));
  }
}

function paintChurch(ctx, R) {
  const b = 372, wall = hex('#fbe3b4');
  const body = (x, y, w, h, c = wall) => rect(ctx, x, y, w, h, grad(ctx, x, 0, x + w, 0, [[0, css(mix(c, hex('#fff6d8'), 0.7))], [0.45, css(c)], [1, css(mix(c, hex('#8a5a86'), 0.55))]]));
  const dome = (cx, cy, r, k = 1.05) => {
    ctx.beginPath(); ctx.moveTo(cx - r, cy); ctx.bezierCurveTo(cx - r, cy - r * k, cx - r * 0.35, cy - r * k * 1.15, cx, cy - r * k * 1.2);
    ctx.bezierCurveTo(cx + r * 0.35, cy - r * k * 1.15, cx + r, cy - r * k, cx + r, cy);
    ctx.fillStyle = grad(ctx, cx - r, 0, cx + r, 0, [[0, '#b9e0c4'], [0.35, '#3fa39c'], [1, '#1f4f70']]); ctx.fill();
    for (let i = -2; i <= 2; i++) { ctx.beginPath(); ctx.moveTo(cx + i * r * 0.36, cy); ctx.quadraticCurveTo(cx + i * r * 0.34, cy - r * 0.8, cx, cy - r * k * 1.18); ctx.strokeStyle = 'rgba(240,235,180,.6)'; ctx.lineWidth = r * 0.05; ctx.stroke(); }
    line(ctx, [cx, cy - r * k * 1.2, cx, cy - r * k * 1.2 - r * 0.6], '#ffd36a', r * 0.1);
    oval(ctx, cx, cy - r * k * 1.25, r * 0.11, r * 0.11, '#ffe08a');
  };
  const arch = (cx, y, w, h, fill) => { ctx.beginPath(); ctx.moveTo(cx - w / 2, y); ctx.lineTo(cx - w / 2, y - h + w / 2); ctx.arc(cx, y - h + w / 2, w / 2, Math.PI, 0); ctx.lineTo(cx + w / 2, y); ctx.fillStyle = fill; ctx.fill(); };
  // Nave and drum
  body(1352, b - 92, 150, 104, hex('#f6d29c')); rect(ctx, 1464, b - 88, 38, 100, css(VIOLET, 0.28));
  for (const px of [1354, 1389, 1423, 1457, 1492]) { rect(ctx, px, b - 88, 7, 100, '#fff2d0'); rect(ctx, px + 7, b - 88, 3, 100, css(VIOLET, 0.3)); }
  poly(ctx, [1344, b - 90, 1366, b - 124, 1490, b - 124, 1512, b - 90], '#c5532f'); tiles(ctx, R, 1344, b - 124, 1512, b - 90, 0.9, hex('#c5532f'));
  body(1392, b - 152, 76, 34); for (let i = 0; i < 5; i++) arch(1402 + i * 14, b - 124, 7, 19, '#4a4068');
  rect(ctx, 1387, b - 155, 86, 6, '#fff0cc'); dome(1430, b - 154, 40);
  for (let i = 0; i < 4; i++) { arch(1375.5 + i * 34.4, b - 28, 17, 44, '#fff4d6'); arch(1375.5 + i * 34.4, b - 28, 11, 38, i % 2 ? '#ffb347' : '#4b4a78'); }
  rect(ctx, 1346, b - 92, 162, 7, '#fff0cc'); rect(ctx, 1352, b - 85, 150, 5, css(VIOLET, 0.35));
  // Bell tower stands against the sky as the peak of the whole composition.
  body(1290, 176, 58, b - 164);
  for (const y of [176, 236, 302]) { rect(ctx, 1284, y, 70, 7, '#fff0cc'); rect(ctx, 1290, y + 7, 58, 5, css(VIOLET, 0.35)); }
  arch(1306, 233, 15, 40, '#3e3a63'); arch(1332, 233, 15, 40, '#3e3a63');
  oval(ctx, 1306, 214, 5, 6, '#f3b84a'); oval(ctx, 1332, 214, 5, 6, '#f3b84a');
  oval(ctx, 1319, 272, 18, 18, '#b5673f'); oval(ctx, 1319, 272, 14.5, 14.5, '#fff8e4'); line(ctx, [1319, 262, 1319, 272, 1327, 276], '#3a2f55', 2.6);
  arch(1319, 352, 13, 32, '#4b4a78');
  body(1298, 154, 42, 22); dome(1319, 156, 24, 1.35);
}

// The front street is the first thing the eye reads, so its colours and roofs are chosen, not drawn by lot.
const FRONT = [[0, 'flat'], [10, 'gable'], [9, 'gable'], [5, 'hip'], [4, 'gable'], [8, 'flat'], [6, 'hip'], [7, 'gable'], [3, 'hip'], [1, 'gable']];

/** Decides every house first: the water has to be painted before the town it mirrors. */
function layoutVillage(R) {
  const rows = [ // y of the street, size, left end
    [462, 0.44, 1090], [512, 0.5, 1000], [574, 0.58, 935], [644, 0.68, 872], [722, 0.79, 812], [808, 0.9, 764], [QUAY_TOP, 1.08, QUAY_X + 22]];
  const boxes = [];
  let prev = -1;
  rows.forEach(([y, s, x0], r) => {
    const front = r === rows.length - 1, k = rows.length - 1 - r;
    let x = x0 + R.range(0, 20) * s;
    while (x < W + 30) {
      const w = R.range(front ? 96 : 76, front ? 126 : 138) * s, pick = front ? FRONT[boxes.filter((b) => b.front).length % FRONT.length] : null;
      let c; do c = Math.floor(R.next() * WALLS.length); while (c === prev || boxes.some((b) => b.c === c && Math.abs(b.x - x) < 110 * s && b.r >= r - 1));
      let type = R.pick(['gable', 'hip', 'hip', 'gable', 'flat']);
      if (pick) [c, type] = pick;
      prev = c;
      boxes.push({ x, w, s, front, type, c, r, col: WALLS[c], roof: R.pick(ROOFS), base: front ? y : y + k * 0.000066 * (x + w / 2 - 1420) ** 2,
        h: R.range(front ? 165 : 132, front ? 232 : 186) * s, rh: type === 'flat' ? 8 * s : R.range(24, 42) * s, haze: clamp(0.16 - r * 0.035, 0, 1) });
      x += w + (front ? R.range(0, 5) : R.chance(0.35) ? R.range(14, 40) * s : R.range(2, 9) * s);
    }
  });
  return boxes;
}

/** True where a house in a nearer row will be painted over this spot, so detail there is wasted time. */
const covered = (boxes, x, y, r) => boxes.some((b) => b.r > r && x > b.x && x < b.x + b.w && y > b.base - b.h && y < b.base);

function paintVillage(ctx, R, boxes) {
  let row = -1;
  for (const o of boxes) {
    const { x, s, r } = o;
    if (r !== row && !o.front) {
      for (let g = x - 50; g < W + 20; g += 24 * s + 12) {
        const y = o.base - R.range(22, 70) * s;
        if (covered(boxes, g - 9 * s, y - 12 * s, r - 1) && covered(boxes, g + 9 * s, y - 12 * s, r - 1)) continue;
        if (R.chance(0.7)) foliage(ctx, R, g, y, R.range(18, 34) * s, R.range(16, 30) * s, 21, ...(R.chance(0.16) ? BLOOM : R.pick(GREENS)), 7 * s);
      }
    }
    row = r;
    if (!o.front && R.chance(0.3)) cypress(ctx, R, x - 4 * s, o.base - 20 * s, R.range(150, 215) * s);
    paintHouse(ctx, R, o, boxes);
  }
}

function paintQuay(ctx, R) {
  rect(ctx, QUAY_X, QUAY_TOP, W - QUAY_X, 14, grad(ctx, QUAY_X, 0, W, 0, [[0, '#ffe2a6'], [0.5, '#e8b48c'], [1, '#b98a94']]));
  rect(ctx, QUAY_X, QUAY_TOP + 14, W - QUAY_X, QUAY_WATER - QUAY_TOP - 10, grad(ctx, QUAY_X, 0, W, 0, [[0, '#cf9268'], [0.5, '#9b6a74'], [1, '#6d4e70']]));
  for (let r = 0; r < 3; r++) {
    for (let x = QUAY_X - r * 9; x < W; x += R.range(24, 46)) {
      const c = mix(R.pick([hex('#e6b07c'), hex('#8d5f73'), hex('#c98a74'), hex('#74587c')]), VIOLET, r * 0.14 + (x - QUAY_X) / 5200);
      rect(ctx, Math.max(x, QUAY_X), QUAY_TOP + 16 + r * 14, R.range(22, 32), 11.5, css(c, 0.85));
    }
  }
  rect(ctx, QUAY_X, QUAY_WATER - 9, W - QUAY_X, 9, 'rgba(38,70,66,.8)');
  // Life along the promenade: lamps, café umbrellas, strollers, pots.
  for (let x = QUAY_X + 40; x < W; x += R.range(30, 48)) {
    const k = R.next();
    if (k < 0.24) {
      const c = R.pick(['#f2553f', '#fff0d2', '#f7b52c', '#2f9aa0']);
      line(ctx, [x, QUAY_TOP + 6, x, QUAY_TOP - 36], '#6b4a4a', 2.5);
      poly(ctx, [x - 27, QUAY_TOP - 27, x, QUAY_TOP - 46, x + 27, QUAY_TOP - 27], c);
      poly(ctx, [x + 4, QUAY_TOP - 27, x, QUAY_TOP - 46, x + 27, QUAY_TOP - 27], css(VIOLET, 0.3));
      rect(ctx, x - 14, QUAY_TOP - 9, 28, 3, '#fff2d8'); rect(ctx, x - 2, QUAY_TOP - 6, 3, 12, '#6b4a4a');
    } else if (k < 0.62) {
      const c = R.pick(['#e8453c', '#2e6fae', '#fff2da', '#f3b233', '#3a8a72', '#8a4a9a']), hh = R.range(27, 33);
      rect(ctx, x - 4, QUAY_TOP + 7 - hh * 0.45, 3.4, hh * 0.45, '#33304f'); rect(ctx, x + 1, QUAY_TOP + 7 - hh * 0.45, 3.4, hh * 0.45, '#33304f');
      poly(ctx, [x - 6, QUAY_TOP + 7 - hh * 0.4, x - 4.5, QUAY_TOP + 7 - hh * 0.85, x + 5, QUAY_TOP + 7 - hh * 0.85, x + 6.5, QUAY_TOP + 7 - hh * 0.4], c);
      oval(ctx, x, QUAY_TOP + 5 - hh, 4.2, 5, '#c98360'); oval(ctx, x + 1, QUAY_TOP + 2.5 - hh, 4.6, 3.6, '#4a2c34');
    } else if (k < 0.8) {
      poly(ctx, [x - 8, QUAY_TOP - 6, x + 8, QUAY_TOP - 6, x + 6, QUAY_TOP + 8, x - 6, QUAY_TOP + 8], '#c65f38');
      foliage(ctx, R, x, QUAY_TOP - 15, 13, 12, 22, ...(R.chance(0.6) ? BLOOM : GREENS[1]), 4);
    }
  }
  for (let x = QUAY_X + 70; x < W; x += 190) {
    line(ctx, [x, QUAY_TOP + 8, x, QUAY_TOP - 74], '#2d2946', 4);
    oval(ctx, x, QUAY_TOP - 82, 21, 21, 'rgba(255,220,120,.35)'); oval(ctx, x, QUAY_TOP - 82, 8.5, 10, '#fff3b0');
    poly(ctx, [x - 9, QUAY_TOP - 91, x, QUAY_TOP - 99, x + 9, QUAY_TOP - 91], '#2d2946');
  }
}

/** What the water at (x, y) mirrors: the front-most house, the hill, or the sky. */
function mirrored(boxes, x, y) {
  if (x > 560 + Math.max(0, 900 - y) * 0.3 && y > 760) {
    const shore = x > QUAY_X ? QUAY_WATER : 780 + (x - 560) * 1.1, m = shore - (y - shore) * 1.22;
    if (m > QUAY_TOP && x > QUAY_X) return hex('#8a5f70');
    for (let i = boxes.length - 1; i >= 0; i--) {
      const b = boxes[i];
      if (x < b.x || x > b.x + b.w * 1.06 || m > b.base || m < b.base - b.h - b.rh) continue;
      if (m < b.base - b.h) return b.type === 'flat' ? b.col : b.roof;
      const u = ((x - b.x) / b.w) * Math.max(1, Math.round(b.w / (43 * b.s))) % 1, v = ((b.base - m) / (47 * b.s)) % 1;
      if (u > 0.3 && u < 0.7 && v > 0.3 && v < 0.75) return (i + Math.floor(m / 47)) % 3 ? hex('#3b3f63') : hex('#ffc65a');
      return u > 0.86 ? mix(b.col, VIOLET, 0.35) : b.col;
    }
    if (x < QUAY_X + 6 && m > 700) return hex('#96677a');
    if (m > hillY(x)) return hex('#6d8052');
    return skyAt(x, m);
  }
  return skyAt(x, HORIZON - (y - HORIZON) * 0.82);
}

function paintWater(ctx, R, boxes) {
  rect(ctx, 0, HORIZON, W, H - HORIZON, grad(ctx, 0, HORIZON, 0, H, [[0, '#ffd08a'], [0.18, '#e59a86'], [0.45, '#7f7ba6'], [0.75, '#2f5f86'], [1, '#173f63']]));
  for (let y = HORIZON + 2; y < H + 10;) {
    const near = (y - HORIZON) / (H - HORIZON), step = 3.8 + near * 7.4, len = 24 + near * 52;
    for (let x = R.range(-len, 0); x < W + len; x += len * R.range(0.62, 1)) {
      if ((x > QUAY_X + 90 && y < QUAY_TOP) || (x > 1300 && y > 1290)) continue; // under the town or the jetty
      const sx = x + Math.sin(y * 0.16 + x * 0.01) * (3 + near * 15) + R.range(-1, 1) * (3 + near * 13);
      let c = mirrored(boxes, sx, y + R.range(-4, 4));
      // Yellow walls sink towards indigo; mixed with teal they would turn green.
      c = mix(c, x > 640 && y > 900 ? INDIGO : DEEP, clamp(0.06 + near * 0.4 + R.range(-0.12, 0.14), 0, 1));
      lens(ctx, x, y, len * R.range(0.6, 1.1), step * R.range(0.55, 0.95), css(c, 0.93));
    }
    y += step;
  }
  // Troughs and sky-lit crests over the reflections.
  for (let i = 0; i < 620; i++) {
    const near = R.next() ** 0.75, y = HORIZON + near * (H - HORIZON), x = R.range(0, W);
    const c = R.chance(0.5) ? mix(hex('#123a58'), hex('#5b5f94'), R.next()) : mix(hex('#ffb98a'), hex('#a9c7dc'), R.next());
    lens(ctx, x, y, 10 + near * R.range(20, 62), 0.8 + near * R.range(1, 3.4), css(c, 0.62));
  }
  for (let i = 0; i < 150; i++) {
    const near = R.range(0.5, 1);
    lens(ctx, R.range(700, W), HORIZON + near * (H - HORIZON), 8 + near * R.range(8, 36), near * R.range(1, 2.6), css(R.pick([hex('#ffd98a'), hex('#ffb070'), hex('#ffc9b0')]), 0.8));
  }
  // The sun's road.
  for (let i = 0; i < 560; i++) {
    const near = R.next(), y = HORIZON + 3 + near * (H - HORIZON), spread = 34 + near * 150;
    const x = SUN.x + (R.next() + R.next() + R.next() - 1.5) * spread;
    lens(ctx, x, y, 9 + near * R.range(12, 48), 1 + near * R.range(1, 4), css(R.pick([hex('#fff6cf'), hex('#ffe08c'), hex('#ffbd62'), hex('#ff9560')]), 0.88));
  }
}

/** Broken ripples of colour below a boat. `at(u, v)` gives the colour, or null for open water. */
function ripple(ctx, R, x, y, half, depth, at) {
  const step = 3 + half * 0.025;
  for (let v = 0; v < 1; v += step / depth) {
    for (let u = -1; u < 1; u += R.range(0.14, 0.3)) {
      const c = at(u + R.range(-0.05, 0.05), v);
      if (!c || R.next() < v * 0.45) continue;
      lens(ctx, x + u * half + Math.sin(v * 22) * half * 0.05, y + v * depth + R.range(-0.5, 0.5) * step, half * R.range(0.1, 0.32), step * R.range(0.45, 0.8), css(mix(c, INDIGO, 0.16 + v * 0.22), 0.92));
    }
  }
}

/**
 * A painted wooden boat seen from the side. Drawn in a 200-unit-long frame with the bow at +x.
 * `bands` are the hull colours from the rail down.
 */
function boat(ctx, R, x, y, k, dir, bands, opt = {}) {
  ripple(ctx, R, x, y, 98 * k, (opt.mast ? 92 : 52) * k, (u, v) => (opt.mast && v > 0.5 ? (Math.abs(u * dir - 0.02) < 0.1 ? hex('#7a4a3a') : null) : Math.abs(u) < 1 - v * 0.7 ? bands[Math.min(bands.length - 1, Math.floor((1 - v) * bands.length))] : null));
  ctx.save(); ctx.translate(x, y); ctx.scale(k * dir, k);
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  lens(ctx, 0, 6, 104, 5, 'rgba(18,34,66,.7)');
  // Inside of the far rail, then ribs and thwarts.
  ctx.beginPath(); ctx.moveTo(-94, -30); ctx.quadraticCurveTo(10, -46, 106, -54); ctx.quadraticCurveTo(30, -18, -94, -26); ctx.closePath();
  ctx.fillStyle = '#6a3a34'; ctx.fill(); ctx.strokeStyle = css(mix(bands[0], GOLD, 0.5)); ctx.lineWidth = 3; ctx.stroke();
  for (let i = -80; i < 80; i += 14) line(ctx, [i, -34 - (i + 90) * 0.075, i + 3, -24], '#b8734a', 2.4);
  if (opt.cabin) {
    poly(ctx, [-58, -26, -58, -66, 0, -66, 6, -26], grad(ctx, -58, 0, 6, 0, [[0, '#fff6df'], [0.6, '#f3dcc0'], [1, '#b98fa0']]));
    poly(ctx, [-64, -66, -60, -73, 4, -73, 10, -66], css(opt.cabin));
    line(ctx, [-62, -72, 3, -72], '#ffe0a0', 1.6);
    for (const wx of [-51, -33, -15]) { rect(ctx, wx, -59, 13, 15, '#8a4a38'); rect(ctx, wx + 1.6, -57.4, 9.8, 11.8, grad(ctx, 0, -58, 0, -45, opt.eye ? [[0, '#fff0a8'], [1, '#f49a44']] : [[0, '#ffe9a0'], [1, '#5f7fa8']])); }
    rect(ctx, -58, -38, 62, 4, css(opt.cabin));
    if (opt.eye) {
      for (let i = 0; i < 9; i++) rect(ctx, -56 + i * 6.6, -65, 0.8, 5, css(hex('#c9a08a'), 0.8));
      rect(ctx, -44, -80, 7, 7, '#fff0a8'); rect(ctx, -45, -82, 9, 2.4, '#4a3550');
      line(ctx, [-20, -73, -23, -98], '#4a3550', 1.3); line(ctx, [-13, -73, -11, -88], '#4a3550', 1.3); oval(ctx, -11, -89, 3.4, 2, '#fff0d8');
      for (let q = 0; q < 8; q++) { ctx.beginPath(); ctx.arc(-26.5, -35, 6.4, q * 0.7854, (q + 1) * 0.7854); ctx.strokeStyle = q % 2 ? '#fff6e4' : '#e8452f'; ctx.lineWidth = 4; ctx.lineCap = 'butt'; ctx.stroke(); }
      ctx.lineCap = 'round';
    }
  }
  if (opt.mast) {
    line(ctx, [14, -26, 14, -150], '#7a4631', 4.5); line(ctx, [12.6, -26, 12.6, -150], '#f3b46a', 1.4);
    line(ctx, [14, -52, 74, -92], '#7a4631', 3); line(ctx, [14, -146, 104, -54], '#4a3550', 1); line(ctx, [14, -146, -90, -32], '#4a3550', 1); line(ctx, [14, -128, 74, -92], '#4a3550', 1);
    const flags = ['#f2483d', '#ffd24a', '#fff4dc', '#2f9aa8', '#ff8a3a', '#f06a94'];
    for (let i = 1; i < 13; i++) {
      const t = i / 13, fx = 14 - 104 * t, fy = -146 + 114 * t, sag = 0;
      if (fx < -2 && fy < -78 || fx < -66) poly(ctx, [fx, fy + sag, fx - 5.5, fy + 6, fx + 1, fy + 11], flags[i % 6]);
    }
    for (let i = 1; i < 11; i++) { const t = i / 11, fx = 14 + 90 * t, fy = -146 + 92 * t; poly(ctx, [fx, fy, fx + 5, fy + 5, fx - 1, fy + 10], flags[(i + 2) % 6]); }
  }
  if (opt.eye) {
    line(ctx, [31, -62, 40, -54], '#e0a52a', 6);
    poly(ctx, [18, -26, 20, -62, 25, -68, 33, -68, 38, -60, 38, -26], grad(ctx, 18, 0, 38, 0, [[0, '#ffe070'], [0.5, '#f5b52e'], [1, '#b8682e']]));
    line(ctx, [28, -66, 28, -28], '#a8602c', 1.2); oval(ctx, 28.5, -73, 5.6, 6.4, '#d9946a'); oval(ctx, 31, -69.5, 4.4, 3.6, '#fff0dc');
    poly(ctx, [18, -75, 22, -83, 33, -83, 40, -74], '#d8432f'); line(ctx, [18, -75, 40, -74], '#8a2b38', 1.6);
  }
  if (opt.nets) {
    foliage(ctx, R, 50, -38, 27, 12, 40, hex('#1f5a6c'), hex('#58b0a4'), 4);
    for (let i = 0; i < 9; i++) { ctx.beginPath(); ctx.moveTo(26 + i * 6, -30); ctx.quadraticCurveTo(38 + i * 3, -54, 60 + i * 2, -34 - i); ctx.strokeStyle = i % 2 ? '#f0c878' : '#174a60'; ctx.lineWidth = 0.9; ctx.stroke(); }
    for (const [bx, by, c] of [[24, -36, '#ff6a2b'], [33, -47, '#ffd04a'], [62, -48, '#f2483d'], [72, -43, '#ff8a3a']]) { oval(ctx, bx, by, 6, 6, c); oval(ctx, bx - 2, by - 2, 2, 2, '#fff0c0'); }
    rect(ctx, -86, -44, 20, 14, '#d99a4e'); line(ctx, [-86, -39, -66, -39], '#8a4a38', 1.4); line(ctx, [-86, -34.5, -66, -34.5], '#8a4a38', 1.4);
    for (let i = 0; i < 9; i++) lens(ctx, -84 + i * 2, -46 + (i % 3), 5, 1.4, i % 2 ? '#cfe3ea' : '#7f9ec0');
  }
  // Hull
  const hull = () => { ctx.beginPath(); ctx.moveTo(-94, -28); ctx.quadraticCurveTo(28, -14, 107, -56); ctx.quadraticCurveTo(98, -18, 80, 6); ctx.lineTo(-84, 6); ctx.quadraticCurveTo(-92, -8, -94, -28); ctx.closePath(); };
  hull(); ctx.fillStyle = css(bands[bands.length - 1]); ctx.fill();
  ctx.save(); hull(); ctx.clip();
  const bh = 36 / bands.length;
  for (let b = bands.length - 1; b >= 0; b--) {
    const o = b * bh;
    ctx.beginPath(); ctx.moveTo(-96, -29 + o); ctx.quadraticCurveTo(28, -15 + o, 110, -58 + o * 1.35);
    ctx.lineTo(110, -58 + (o + bh) * 1.35); ctx.quadraticCurveTo(28, -15 + o + bh, -96, -29 + o + bh); ctx.closePath();
    ctx.fillStyle = css(bands[b]); ctx.fill();
    ctx.beginPath(); ctx.moveTo(-96, -29 + o + bh); ctx.quadraticCurveTo(28, -15 + o + bh, 110, -58 + (o + bh) * 1.35);
    ctx.strokeStyle = 'rgba(50,25,70,.4)'; ctx.lineWidth = 0.9; ctx.stroke();
  }
  // The sun is on the page's left whichever way the boat points.
  const lx = -100 * dir;
  rect(ctx, -110, -70, 220, 90, grad(ctx, lx, 0, -lx, 0, [[0, 'rgba(255,215,130,.5)'], [0.35, 'rgba(255,215,130,0)'], [0.6, 'rgba(60,30,90,.05)'], [1, 'rgba(60,30,90,.5)']]));
  for (let i = 0; i < 16; i++) lens(ctx, R.range(-85, 85), R.range(-8, 5), R.range(5, 16), R.range(0.6, 1.4), css(R.chance(0.6) ? hex('#ffe2a0') : DEEP, 0.55));
  ctx.restore();
  ctx.beginPath(); ctx.moveTo(-95, -28); ctx.quadraticCurveTo(28, -14, 108, -56); ctx.strokeStyle = '#8a4a34'; ctx.lineWidth = 4.4; ctx.stroke();
  ctx.beginPath(); ctx.moveTo(-95, -29.5); ctx.quadraticCurveTo(28, -15.5, 108, -57.5); ctx.strokeStyle = '#ffd793'; ctx.lineWidth = 1.7; ctx.stroke();
  if (opt.eye) { oval(ctx, 82, -34, 7.5, 4.6, '#fff8e6', -0.4); oval(ctx, 83, -34, 3.4, 3.6, '#2a4f8f'); oval(ctx, 83.4, -34.2, 1.6, 1.8, '#1a1630'); line(ctx, [74, -36, 82, -41, 91, -41], '#7a2f3a', 1.8); }
  if (opt.eye) {
    for (const fx of [-70, -34, 4, 40]) {
      line(ctx, [fx, -25, fx, -14], '#f7e6c0', 1.3);
      oval(ctx, fx + 1, -7, 8, 8.4, 'rgba(40,20,60,.45)'); oval(ctx, fx, -8, 7.6, 8, '#3a3050'); oval(ctx, fx - 1, -9, 6, 6.2, '#5c4a6c'); oval(ctx, fx, -8, 3.4, 3.8, '#1f6e9a');
    }
  }
  if (opt.fenders) for (const fx of [-60, -22, 18]) { line(ctx, [fx, -23, fx, -12], '#f7e6c0', 1.2); oval(ctx, fx, -8, 4, 6.5, '#fff1d6'); oval(ctx, fx + 1.4, -7, 2, 5, '#c88a92'); }
  ctx.restore();
}

function sailboat(ctx, R, x, y, k) {
  ripple(ctx, R, x, y, 54 * k, 128 * k, (u, v) => (v < 0.14 ? hex('#fff0d8') : Math.abs(u) < 0.8 * (1.05 - v) ? (u < 0 ? hex('#f7a24a') : hex('#cf3f35')) : null));
  ctx.save(); ctx.translate(x, y); ctx.scale(k, k);
  const sail = (p, a, b) => {
    ctx.beginPath(); ctx.moveTo(p[0], p[1]); ctx.quadraticCurveTo(p[2], p[3], p[4], p[5]); ctx.quadraticCurveTo(p[6], p[7], p[8], p[9]); ctx.closePath();
    ctx.fillStyle = grad(ctx, Math.min(p[0], p[4], p[8]), 0, Math.max(p[0], p[4], p[8]) + 20, 0, [[0, a], [1, b]]); ctx.fill();
    ctx.save(); ctx.clip(); for (let yy = -140; yy < 0; yy += 17) { line(ctx, [-70, yy + 6, 80, yy - 3], 'rgba(120,30,50,.45)', 1.3); line(ctx, [-70, yy + 9, 80, yy], 'rgba(255,225,150,.35)', 4); } ctx.restore();
  };
  line(ctx, [0, -10, 0, -152], '#5a3240', 3);
  sail([-3, -146, -16, -70, -54, -18, -28, -13, -3, -16], '#ffd36e', '#f28a3c');
  sail([4, -150, 48, -74, 58, -18, 30, -12, 4, -17], '#ef5a3c', '#a82f45');
  poly(ctx, [0, -152, 16, -158, 0, -163], '#ffd24a');
  poly(ctx, [-60, -13, 62, -14, 48, 4, -48, 4], grad(ctx, -60, 0, 60, 0, [[0, '#fffaf0'], [1, '#b99ab8']]));
  poly(ctx, [-57, -8, 57, -9, 54, -4, -54, -4], '#23708c');
  oval(ctx, 20, -19, 4, 5, '#c98360'); poly(ctx, [14, -8, 16, -16, 25, -16, 27, -8], '#fff0da');
  ctx.restore();
}

function paintLighthouse(ctx, R) {
  for (let i = 0; i < 120; i++) {
    const t = R.next(), x = -10 + t * 262, y = 690 + R.range(-16, 16) * (1.25 - t), s = R.range(9, 18), c = mix(hex('#e79a78'), hex('#5f4474'), R.next());
    poly(ctx, [x - s, y + s * 0.6, x - s * 0.5, y - s * 0.5, x + s * 0.5, y - s * 0.6, x + s, y + s * 0.6], css(c));
    poly(ctx, [x + s * 0.2, y - s * 0.5, x + s * 0.5, y - s * 0.6, x + s, y + s * 0.6, x + s * 0.3, y + s * 0.6], css(hex('#ffcf90'), 0.6));
  }
  // The sun sits to the right of the tower, so here the lit side flips.
  const cx = 122, b = 678, tw = (y) => 17 + (y - 470) * 0.05;
  for (let i = 0; i < 5; i++) {
    const y0 = 478 + i * 40, y1 = y0 + 40;
    poly(ctx, [cx - tw(y0), y0, cx + tw(y0), y0, cx + tw(y1), y1, cx - tw(y1), y1], i % 2 ? grad(ctx, cx - 20, 0, cx + 24, 0, [[0, '#8a2b48'], [1, '#ff6a48']]) : grad(ctx, cx - 20, 0, cx + 24, 0, [[0, '#a98cb4'], [1, '#fff3cf']]));
  }
  for (const y of [530, 600]) rect(ctx, cx - 4, y, 7, 12, '#3f3560');
  rect(ctx, cx - 24, 470, 48, 8, '#4a3560'); for (let i = -22; i <= 22; i += 5.5) rect(ctx, cx + i, 459, 1.6, 12, '#4a3560'); rect(ctx, cx - 23, 458, 47, 2, '#4a3560');
  oval(ctx, cx, 452, 34, 26, 'rgba(255,240,160,.4)'); rect(ctx, cx - 11, 438, 22, 32, '#fff1a0'); rect(ctx, cx - 1, 438, 2, 32, '#6a4a60'); rect(ctx, cx - 12, 438, 3, 32, '#6a4a60'); rect(ctx, cx + 9, 438, 3, 32, '#6a4a60');
  poly(ctx, [cx - 16, 439, cx, 416, cx + 16, 439], '#c43a42'); line(ctx, [cx, 418, cx, 404], '#4a3560', 2);
  poly(ctx, [cx + 24, b, cx + 24, b - 28, cx + 68, b - 28, cx + 68, b], '#f4cfa0'); poly(ctx, [cx + 20, b - 27, cx + 46, b - 44, cx + 72, b - 27], '#b8452c'); rect(ctx, cx + 34, b - 19, 8, 10, '#ffe08a'); rect(ctx, cx + 51, b - 20, 9, 20, '#3f6f80');
}

function paintJetty(ctx, R) {
  // Planks run away from the viewer; the edge follows one straight line so the deck reads as flat.
  const edge = (x) => 1262 - (x - 1210) * 0.165, x0 = 1196;
  for (const px of [1236, 1420, 1610]) { rect(ctx, px, edge(px), 20, 120, '#3a2a44'); }
  poly(ctx, [x0, edge(x0), W, edge(W), W, H, x0 - 66, H], '#8a5a4a');
  ctx.save(); ctx.clip();
  for (let i = 0; i < 24; i++) {
    const a = x0 + i * 27, sl = 66 - i * 1.6, c = mix(R.pick([hex('#d99a63'), hex('#b97852'), hex('#e8b277'), hex('#a5684f')]), VIOLET, i * 0.012);
    poly(ctx, [a, edge(a), a + 25, edge(a + 25), a + 25 - sl, H, a - sl - 3, H], css(c));
    for (let g = 0; g < 4; g++) { const u = R.range(3, 21), v = R.range(0, 0.6), v2 = v + R.range(0.15, 0.4), yy = edge(a); line(ctx, [a + u - sl * v, yy + (H - yy) * v, a + u - sl * v2, yy + (H - yy) * v2], css(R.chance(0.5) ? hex('#7a4348') : hex('#ffd090'), 0.6), 2.2); }
    oval(ctx, a + 9, edge(a) + 15, 2, 2, '#4a2c40');
  }
  ctx.restore();
  line(ctx, [x0 - 2, edge(x0) + 2, W, edge(W) + 2], '#ffd796', 6); line(ctx, [x0 - 1, edge(x0) + 8, W, edge(W) + 8], '#6a3c4a', 5);
  // Bollard and coiled rope
  const post = (x, y, h) => {
    oval(ctx, x + 16, y + 2, 32, 8, 'rgba(60,30,70,.5)');
    const wood = grad(ctx, x - 17, 0, x + 17, 0, [[0, '#f0b270'], [0.4, '#9a5f4a'], [1, '#4a2f4c']]);
    rect(ctx, x - 17, y - h, 34, h, wood); oval(ctx, x, y, 17, 7, wood); oval(ctx, x, y - h, 17, 7.5, '#ffd696'); oval(ctx, x + 2, y - h, 10, 4, '#d99a63');
    for (let i = 0; i < 4; i++) { ctx.beginPath(); ctx.ellipse(x, y - h * 0.55 + i * 6, 18.5, 6, 0, 0, Math.PI); ctx.strokeStyle = i % 2 ? '#d8b078' : '#fff0c8'; ctx.lineWidth = 4.6; ctx.stroke(); }
  };
  post(1262, 1290, 78);
  for (let i = 0; i < 6; i++) {
    const rx = 48 - i * 3, y = 1322 - i * 7;
    for (const [c, lw, d] of [['#7a4a4a', 9, 2], ['#d9a566', 7, 0], ['#fff0c4', 2.4, -2]]) { ctx.beginPath(); ctx.ellipse(1340 + (i % 2) * 3, y + d, rx, rx * 0.36, 0, 0, 6.2832); ctx.strokeStyle = c; ctx.lineWidth = lw; ctx.stroke(); }
  }
  oval(ctx, 1341, 1287, 28, 9, '#5a3648'); 
  for (const [c, lw, d] of [['#7a4a4a', 8, 2], ['#e6b878', 6, 0]]) { ctx.beginPath(); ctx.moveTo(1382, 1330 + d); ctx.bezierCurveTo(1410, 1346 + d, 1424, 1306 + d, 1446, 1324 + d); ctx.strokeStyle = c; ctx.lineWidth = lw; ctx.stroke(); }
  lobsterPot(ctx, 1640, 1260, 1.15); lobsterPot(ctx, 1712, 1212, 0.95);
  for (const [bx, by, r, c] of [[1604, 1300, 25, '#ff6a2b'], [1662, 1320, 21, '#ffcf3f'], [1716, 1312, 27, '#ec3f4f']]) {
    oval(ctx, bx + 9, by + r * 0.75, r * 1.1, r * 0.35, 'rgba(60,30,70,.5)'); oval(ctx, bx, by, r, r, c); oval(ctx, bx + r * 0.22, by + r * 0.2, r * 0.74, r * 0.74, css(VIOLET, 0.22));
    oval(ctx, bx - r * 0.35, by - r * 0.38, r * 0.34, r * 0.25, '#fff3cc', -0.6); rect(ctx, bx - 4, by - r - 7, 8, 9, '#3a2f55');
    ctx.beginPath(); ctx.ellipse(bx, by, r, r * 0.3, 0, 0, Math.PI); ctx.strokeStyle = '#fff3dc'; ctx.lineWidth = 4; ctx.stroke();
  }
  poly(ctx, [1752, 1236, 1800, 1236, 1800, 1318, 1762, 1318], grad(ctx, 1750, 0, 1800, 0, [[0, '#f09a5e'], [1, '#a8482f']])); rect(ctx, 1747, 1228, 60, 13, '#ffb478');
  foliage(ctx, R, 1782, 1190, 54, 50, 110, GREENS[0][0], GREENS[1][1], 10);
  for (let i = 0; i < 30; i++) { const bx = 1782 + R.range(-48, 30), by = 1186 + R.range(-46, 40); for (let p = 0; p < 4; p++) oval(ctx, bx + Math.cos(p * 1.6) * 5, by + Math.sin(p * 1.6) * 5, 5, 4.4, p % 2 ? '#ff4f6e' : '#d81f4f'); oval(ctx, bx, by, 2.4, 2.4, '#ffe08a'); }
  cat(ctx, 1486, 1288);
}

function lobsterPot(ctx, x, y, k) {
  ctx.save(); ctx.translate(x, y); ctx.scale(k, k);
  const shell = () => { ctx.beginPath(); ctx.moveTo(-38, 14); ctx.lineTo(-38, -20); ctx.quadraticCurveTo(-34, -44, 0, -44); ctx.quadraticCurveTo(34, -44, 38, -20); ctx.lineTo(38, 14); ctx.closePath(); };
  shell(); ctx.fillStyle = '#3d3355'; ctx.fill(); ctx.save(); shell(); ctx.clip();
  for (let i = -9; i < 10; i++) { line(ctx, [i * 10, 16, i * 10 + 34, -48], '#2f8f8a', 2); line(ctx, [i * 10, 16, i * 10 - 34, -48], '#74c0a4', 2); }
  ctx.restore(); shell(); ctx.strokeStyle = '#d99a58'; ctx.lineWidth = 5; ctx.stroke(); line(ctx, [0, -44, 0, 14], '#d99a58', 4); line(ctx, [-38, -14, 38, -14], '#b87848', 3.5);
  rect(ctx, -43, 11, 86, 8, '#f2bb74'); ctx.restore();
}

/** A ginger cat with its back to us, watching the boats come in. */
function cat(ctx, x, y) {
  const fur = grad(ctx, x - 40, 0, x + 40, 0, [[0, '#ffc266'], [0.4, '#ee8430'], [1, '#a4482f']]);
  oval(ctx, x + 22, y + 5, 62, 11, 'rgba(60,30,70,.5)');
  ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(x + 24, y - 4); ctx.bezierCurveTo(x + 70, y + 8, x + 92, y - 16, x + 74, y - 34); ctx.strokeStyle = '#c9622c'; ctx.lineWidth = 12; ctx.stroke();
  ctx.beginPath(); ctx.moveTo(x + 80, y - 20); ctx.lineTo(x + 74, y - 34); ctx.strokeStyle = '#fff0d8'; ctx.stroke();
  ctx.beginPath(); ctx.moveTo(x - 20, y - 78); ctx.bezierCurveTo(x - 32, y - 50, x - 48, y - 26, x - 36, y); ctx.quadraticCurveTo(x, y + 10, x + 36, y); ctx.bezierCurveTo(x + 48, y - 26, x + 32, y - 50, x + 20, y - 78); ctx.closePath(); ctx.fillStyle = fur; ctx.fill();
  for (const d of [-1, 1]) {
    ctx.beginPath(); ctx.moveTo(x + d * 30, y - 96); ctx.quadraticCurveTo(x + d * 33, y - 122, x + d * 27, y - 136); ctx.quadraticCurveTo(x + d * 12, y - 126, x + d * 5, y - 114); ctx.closePath(); ctx.fillStyle = d < 0 ? '#ffbe62' : '#c25f30'; ctx.fill();
    poly(ctx, [x + d * 26, y - 108, x + d * 25.5, y - 127, x + d * 13, y - 116], d < 0 ? '#e8894a' : '#8f3f30');
    for (const v of [-4, 2]) line(ctx, [x + d * 28, y - 90, x + d * 48, y - 90 + v], '#fff3dc', 1.6);
  }
  oval(ctx, x, y - 94, 33, 27, fur);
  for (const [a, b] of [[-60, 20], [-46, 25], [-32, 29], [-18, 30]]) for (const d of [-1, 1]) { ctx.beginPath(); ctx.moveTo(x + d * b, y + a); ctx.quadraticCurveTo(x + d * b * 0.6, y + a - 2, x + d * b * 0.32, y + a + 5); ctx.strokeStyle = '#a5452a'; ctx.lineWidth = 5; ctx.stroke(); }
  for (const d of [-7, 0, 7]) line(ctx, [x + d * 1.3, y - 117, x + d, y - 100], '#a5452a', 4.4);
  line(ctx, [x - 21, y - 74, x, y - 69, x + 21, y - 74], '#2f8fa0', 6);
}

function paintGulls(ctx) {
  for (const [x, y, k, r] of [[1080, 300, 1, -0.1], [990, 252, 0.75, 0.1], [600, 210, 1.1, 0.12], [1130, 236, 0.6, 0], [330, 470, 0.6, 0.1]]) {
    ctx.save(); ctx.translate(x, y); ctx.rotate(r); ctx.scale(k, k);
    ctx.beginPath(); ctx.moveTo(-44, -12); ctx.quadraticCurveTo(-20, -24, 0, 0); ctx.quadraticCurveTo(22, -26, 46, -14); ctx.quadraticCurveTo(22, -12, 6, 7); ctx.quadraticCurveTo(0, 11, -7, 7); ctx.quadraticCurveTo(-22, -10, -44, -12); ctx.fillStyle = '#fffaf0'; ctx.fill();
    ctx.beginPath(); ctx.moveTo(2, 1); ctx.quadraticCurveTo(22, -26, 46, -14); ctx.quadraticCurveTo(22, -12, 6, 7); ctx.fillStyle = '#c3a6c6'; ctx.fill();
    poly(ctx, [-44, -12, -30, -19, -32, -11], '#4a3d62'); poly(ctx, [46, -14, 32, -20, 34, -12], '#4a3d62'); poly(ctx, [-3, 8, 0, 14, 3, 8], '#f6a13a');
    ctx.restore();
  }
}

/**
 * Paints the whole picture.
 * @param {CanvasRenderingContext2D} ctx
 * @param {number} w width in canvas pixels
 * @param {number} h height in canvas pixels (4:3 with w)
 */
function draw(ctx, w, h) {
  let seed = 20417;
  // Every layer gets its own generator, so changing one never reshuffles the others.
  const next = () => makeRng(seed += 101), B = (...l) => l.map(hex);
  ctx.save();
  ctx.scale(w / W, h / H);
  paintSky(ctx, next());
  paintDistance(ctx, next());
  const boxes = layoutVillage(next());
  paintWater(ctx, next(), boxes);
  paintHill(ctx, next(), boxes);
  paintChurch(ctx, next());
  paintVillage(ctx, next(), boxes);
  paintRocks(ctx, next());
  paintQuay(ctx, next());
  paintLighthouse(ctx, next());
  sailboat(ctx, next(), 296, 838, 1.45);
  boat(ctx, next(), 850, 1000, 0.62, 1, B('#fff0d6', '#2f8f9a', '#c23b3f'));
  boat(ctx, next(), 1030, 1010, 0.7, -1, B('#f6b93b', '#e4503c', '#8a2f45'), { cabin: hex('#2f7f8a') });
  boat(ctx, next(), 1236, 1004, 0.6, 1, B('#e4503c', '#fff0d6', '#2d5f94'));
  boat(ctx, next(), 1420, 1018, 0.76, -1, B('#fff4e0', '#3f9f8a', '#1f5a6a'), { cabin: hex('#e4503c'), fenders: true });
  boat(ctx, next(), 1660, 1014, 0.72, 1, B('#5fb0c8', '#f7d060', '#d9562f'));
  boat(ctx, next(), 960, 1132, 0.86, 1, B('#f3a03a', '#fff0d6', '#c7405c'), { fenders: true });
  boat(ctx, next(), 440, 1206, 2.5, 1, B('#e8402f', '#ffd03f', '#1f86b4', '#1b5f98', '#c5353a'), { cabin: hex('#e8402f'), mast: true, nets: true, eye: true });
  paintJetty(ctx, next());
  paintGulls(ctx);
  // One warm veil from the sun ties sky, town and water together.
  const g = ctx.createRadialGradient(SUN.x, SUN.y, 60, SUN.x, SUN.y, 900);
  g.addColorStop(0, 'rgba(255,205,110,.2)'); g.addColorStop(0.5, 'rgba(255,160,90,.07)'); g.addColorStop(1, 'rgba(255,160,90,0)');
  rect(ctx, 0, 0, W, H, g);
  ctx.restore();
}

export default { id: 'harbour', title: 'Harbor town', draw };
