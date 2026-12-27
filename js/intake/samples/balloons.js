/**
 * "Balloon Festival": patterned hot-air balloons over fields and a winding river at sunrise.
 * An original picture drawn with Canvas 2D calls only.
 *
 * Everything is laid out in an 1800 x 1350 space and scaled to the target. At Insane a piece is
 * about 15 px wide in that space, so most details are drawn at 8 to 30 px: smaller marks would
 * only be averaged away.
 */

const W = 1800;
const H = 1350;
const SUN = { x: 1050, y: 742 };
const TAU = Math.PI * 2;

/* ---------- numbers and colours ---------- */

function makeRng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const lerp = (a, b, t) => a + (b - a) * t;
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const smooth = (t) => { const c = clamp(t, 0, 1); return c * c * (3 - 2 * c); };
const hex = (s) => [parseInt(s.slice(1, 3), 16), parseInt(s.slice(3, 5), 16), parseInt(s.slice(5, 7), 16)];
const pal = (s) => s.split(' ').map(hex);
const mix = (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
const css = (c, a = 1) => `rgba(${Math.round(c[0])},${Math.round(c[1])},${Math.round(c[2])},${a})`;
const pick = (list, r) => list[Math.min(list.length - 1, Math.floor(r() * list.length))];

const WARM = hex('#ffe9b0');
const COOL = hex('#2b2560');
const HAZE = hex('#f3b9a0');
/** Positive k moves a colour toward sunlight, negative k toward violet shadow. */
const tone = (c, k) => (k >= 0 ? mix(c, WARM, k) : mix(c, COOL, -k));

function hash1(n, seed) {
  let h = Math.imul(n | 0, 374761393) ^ Math.imul(seed | 0, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
function noise(x, seed) {
  const i = Math.floor(x);
  return lerp(hash1(i, seed), hash1(i + 1, seed), smooth(x - i));
}

/** Like fbm but with straight slopes between samples, which gives pointed peaks. */
function crag(x, seed) {
  const at = (v, s) => { const i = Math.floor(v); return lerp(hash1(i, s), hash1(i + 1, s), v - i); };
  return at(x, seed) * 0.38 + at(x * 1.9, seed + 1) * 0.42 + at(x * 5.3, seed + 2) * 0.2;
}

const SKY = [[0, '#1c3f86'], [0.16, '#3166ab'], [0.34, '#6d8fca'], [0.5, '#b39bcb'], [0.64, '#ee9fae'],
  [0.78, '#fbb383'], [0.9, '#ffd382'], [1, '#ffecb0']].map(([t, c]) => [t, hex(c)]);
function skyAt(y) {
  const t = clamp(y / 800, 0, 1);
  for (let i = 1; i < SKY.length; i++) {
    if (t <= SKY[i][0]) return mix(SKY[i - 1][1], SKY[i][1], (t - SKY[i - 1][0]) / (SKY[i][0] - SKY[i - 1][0]));
  }
  return SKY[SKY.length - 1][1];
}

/* ---------- small drawing helpers ---------- */

function oval(ctx, x, y, rx, ry, fill, rot = 0) {
  ctx.fillStyle = fill;
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, rot, 0, TAU);
  ctx.fill();
}
function poly(ctx, pts, fill) {
  ctx.beginPath();
  for (let i = 0; i < pts.length; i++) {
    if (i) ctx.lineTo(pts[i][0], pts[i][1]);
    else ctx.moveTo(pts[i][0], pts[i][1]);
  }
  ctx.closePath();
  if (fill) { ctx.fillStyle = fill; ctx.fill(); }
}
function stroke(ctx, pts, colour, width) {
  ctx.strokeStyle = colour;
  ctx.lineWidth = width;
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
  ctx.stroke();
}

/* ---------- sky ---------- */

function drawSky(ctx) {
  const g = ctx.createLinearGradient(0, 0, 0, 800);
  for (const [t, c] of SKY) g.addColorStop(t, css(c));
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, 830);

  // Long brush strokes borrow the colour of a slightly different height, which breaks the
  // gradient into drifting bands.
  const r = makeRng(11);
  for (let i = 0; i < 250; i++) {
    const y = r() * 790;
    const x = r() * W;
    const len = lerp(90, 300, r());
    const c = tone(skyAt(clamp(y + (r() - 0.5) * 230, 0, 800)), (r() - 0.45) * 0.22);
    oval(ctx, x, y + (x - SUN.x) * 0.02, len, lerp(5, 17, r()), css(c, 0.3), -0.05 + r() * 0.06);
  }

  // Sunbeams.
  for (let i = 0; i < 17; i++) {
    const a = Math.PI + (i + 0.3 + r() * 0.5) * (Math.PI / 17);
    const half = 0.026 + r() * 0.03;
    const R = 1150;
    const ray = ctx.createRadialGradient(SUN.x, SUN.y, 60, SUN.x, SUN.y, R);
    ray.addColorStop(0, 'rgba(255,240,180,0.42)');
    ray.addColorStop(0.45, 'rgba(255,205,150,0.17)');
    ray.addColorStop(1, 'rgba(255,190,170,0)');
    poly(ctx, [[SUN.x, SUN.y], [SUN.x + Math.cos(a - half) * R, SUN.y + Math.sin(a - half) * R],
      [SUN.x + Math.cos(a + half) * R, SUN.y + Math.sin(a + half) * R]], ray);
  }

  const glow = ctx.createRadialGradient(SUN.x, SUN.y, 10, SUN.x, SUN.y, 430);
  glow.addColorStop(0, 'rgba(255,250,215,0.95)');
  glow.addColorStop(0.2, 'rgba(255,226,140,0.7)');
  glow.addColorStop(0.5, 'rgba(255,180,110,0.3)');
  glow.addColorStop(1, 'rgba(255,150,120,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(SUN.x - 430, SUN.y - 430, 860, 520);
  oval(ctx, SUN.x, SUN.y, 74, 74, 'rgba(255,214,110,0.75)');
  oval(ctx, SUN.x, SUN.y, 56, 56, '#fff6cf');
}

/**
 * A cumulus bank built like layered paper: each layer is one scalloped silhouette, lower and
 * brighter than the one behind it, with a rim of light on the side that faces the sun.
 */
function cloud(ctx, cx, cy, width, height, seed, cols) {
  const r = makeRng(seed);
  const [light, mid, dark] = cols;
  const layers = 5;
  const d = Math.hypot(SUN.x - cx, SUN.y - cy) || 1;
  const sx = (SUN.x - cx) / d;
  const sy = (SUN.y - cy) / d;
  for (let k = 0; k < layers; k++) {
    const t = k / (layers - 1);
    const lw = width * lerp(0.92, 0.74, t) * lerp(0.9, 1.08, r());
    const lh = height * lerp(1, 0.34, t);
    const ox = cx + (r() - 0.5) * width * 0.22;
    const lobes = [];
    const n = Math.round(lw / (height * 0.3)) + 3;
    const crown = 0.3 + r() * 0.4;
    for (let i = 0; i <= n; i++) {
      const u = i / n;
      const env = Math.pow(Math.sin(Math.PI * clamp(u, 0.02, 0.98)), 0.8) * (1 - 0.5 * Math.abs(u - crown)) * lerp(0.62, 1.1, r());
      const rad = height * lerp(0.13, 0.27, env) * lerp(0.8, 1.2, r());
      const top = cy - lh * env;
      lobes.push([ox + (u - 0.5) * lw, top + rad, rad * 1.25, rad]);
      if (top + rad * 2 < cy) lobes.push([ox + (u - 0.5) * lw * 0.96, (top + rad + cy) / 2, rad * 1.5, (cy - top) * 0.5]);
    }
    lobes.push([ox, cy, lw * 0.56, height * 0.1]);
    const shape = (dx, dy, fill) => {
      ctx.fillStyle = fill;
      ctx.beginPath();
      for (const [x, y, a, b] of lobes) {
        ctx.moveTo(x + dx + a, y + dy);
        ctx.ellipse(x + dx, y + dy, a, b, 0, 0, TAU);
      }
      ctx.fill();
    };
    const g = ctx.createLinearGradient(0, cy - lh * 1.05, 0, cy + height * 0.1);
    g.addColorStop(0, css(mix(dark, mid, t)));
    g.addColorStop(0.5, css(mix(mix(dark, mid, 0.45 + t * 0.55), light, t * 0.6)));
    g.addColorStop(1, css(mix(mid, light, 0.12 + t * 0.88)));
    const rim = height * 0.035;
    shape(sx * rim, sy * rim - rim * 0.5, css(mix(mid, light, 0.75 + t * 0.25)));
    shape(0, 0, g);
  }
  for (let i = 0; i < 7; i++) {
    oval(ctx, cx + (r() - 0.5) * width, cy + height * (0.06 + r() * 0.24), width * lerp(0.1, 0.32, r()),
      height * lerp(0.025, 0.055, r()), css(mix(mid, light, r()), 0.75));
  }
}

function drawClouds(ctx) {
  const high = pal('#ffd5bf #a9a3d8 #5d80c4');
  const rose = pal('#ffe2b4 #f29fb0 #a07fc2');
  const gold = pal('#fff3c8 #ffc48c #e78d97');
  const r = makeRng(5);
  // Mackerel ripples high up: short lenses in curved rows.
  for (let row = 0; row < 9; row++) {
    for (let i = 0; i < 40; i++) {
      const u = (i + (row % 2) * 0.5) / 40;
      const strength = noise(u * 6 + row * 0.35, 71);
      if (strength < 0.42) continue;
      const x = u * 1900 - 50 + r() * 14;
      const y = 10 + row * 15 + Math.sin(u * 5 + 0.6) * 34 + r() * 6;
      const s = (strength - 0.3) * 2;
      oval(ctx, x, y, lerp(10, 34, s) * lerp(0.7, 1.3, r()), lerp(2.5, 6.5, s), css(mix(high[1], high[0], r()), lerp(0.3, 0.62, s)), Math.cos(u * 5 + 0.6) * 0.09 - 0.06);
    }
  }
  cloud(ctx, 120, 262, 520, 140, 21, high);
  cloud(ctx, 1010, 158, 330, 84, 23, high);
  cloud(ctx, 1690, 262, 470, 165, 22, high);
  cloud(ctx, 910, 418, 330, 82, 28, rose);
  cloud(ctx, 40, 482, 420, 125, 24, rose);
  cloud(ctx, 1590, 505, 560, 135, 25, rose);
  cloud(ctx, 330, 660, 640, 92, 26, gold);
  cloud(ctx, 1440, 662, 520, 74, 27, gold);
  cloud(ctx, 800, 622, 270, 50, 29, gold);
}

function drawBirds(ctx) {
  const r = makeRng(77);
  ctx.lineCap = 'round';
  for (let i = 0; i < 13; i++) {
    const side = i % 2 ? 1 : -1;
    const k = Math.ceil(i / 2);
    const x = 985 + side * k * 21 + k * 9 + r() * 6;
    const y = 500 + k * 11 + r() * 6;
    const s = 9 + r() * 4;
    ctx.strokeStyle = '#4a3d72';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(x - s, y - s * 0.45);
    ctx.quadraticCurveTo(x - s * 0.35, y - s * 0.6, x, y);
    ctx.quadraticCurveTo(x + s * 0.35, y - s * 0.6, x + s, y - s * 0.45);
    ctx.stroke();
  }
}

/* ---------- land ---------- */

const lavenderTop = (x) => 1368 - 272 * smooth((x - 1030) / 680) + 7 * Math.sin(x / 70);
const meadowTop = (x) => 1150 + 205 * Math.pow(clamp(x / 800, 0, 1.2), 1.5) + 8 * Math.sin(x / 45);
/** True where the foreground or the picture edge will hide a mark up to 40 px across. */
const unseen = (x, y) => x < -60 || x > W + 60 || y > H + 50
  || (x > 1090 && y > lavenderTop(x) + 45) || (x < 740 && y > meadowTop(x) + 45);

function drawMountains(ctx) {
  const layers = [
    { base: 770, amp: 265, f: 150, seed: 3, top: '#9d8fc8', low: '#f0b3ae', lit: '#ffd2b0', dark: '#7d78b8', snow: true },
    { base: 790, amp: 130, f: 160, seed: 8, top: '#7b74b0', low: '#dc9ca6', lit: '#f7b596', dark: '#5f5f9f', snow: false },
    { base: 815, amp: 82, f: 120, seed: 15, top: '#5a6d9c', low: '#b08fa0', lit: '#d9a48c', dark: '#46588c', snow: false },
  ];
  for (const L of layers) {
    // The range dips in the middle so the sun sits in a pass.
    const ridge = (x) => L.base - L.amp * crag(x / L.f + 40, L.seed) * (0.32 + 0.9 * smooth(Math.abs(x - SUN.x) / 620));
    const pts = [[0, 860]];
    for (let x = 0; x <= W; x += 10) pts.push([x, ridge(x)]);
    pts.push([W, 860]);
    const g = ctx.createLinearGradient(0, L.base - L.amp, 0, 835);
    g.addColorStop(0, L.top);
    g.addColorStop(1, L.low);
    poly(ctx, pts, g);
    const r = makeRng(L.seed);
    const step = 14;
    const sunward = (x) => (x < SUN.x ? 1 : -1);
    // Rock ribs lean away from the crest, lit on the side that faces the sun.
    for (let x = -14; x < W; x += step) {
      const y0 = ridge(x);
      const y1 = ridge(x + step);
      const lift = (L.base - Math.min(y0, y1)) / L.amp;
      const sunny = (y1 - y0) * sunward(x) > 0;
      const len = L.amp * lift * lerp(0.5, 0.95, r());
      const lean = (y1 > y0 ? 1 : -1) * len * lerp(0.2, 0.5, r());
      poly(ctx, [[x, y0], [x + step, y1], [x + step * 0.6 + lean, y1 + len], [x + lean * 0.8, y0 + len * 0.8]],
        css(hex(sunny ? L.lit : L.dark), lerp(0.3, 0.55, r())));
    }
    if (L.snow) {
      // The snow line sits at one height with a ragged edge, so only the summits are white.
      const snowline = (k, y) => Math.max(y, Math.min(612 + hash1(k, 61) * 46, y + 62 + hash1(k, 67) * 30));
      for (let x = -14, k = 0; x < W; x += step, k++) {
        const y0 = ridge(x);
        const y1 = ridge(x + step);
        const sunny = (y1 - y0) * sunward(x) > 0;
        poly(ctx, [[x, y0], [x + step + 1, y1], [x + step + 1, snowline(k + 1, y1)], [x, snowline(k, y0)]],
          '#cfc6ea');
        if (sunny && y0 < 625) {
          const lean = sunward(x) * lerp(6, 22, hash1(k, 73));
          const drop = Math.min(snowline(k, y0) - y0, lerp(18, 52, hash1(k, 79)));
          poly(ctx, [[x, y0], [x + step + 1, y1], [x + step * 0.7 + lean, y1 + drop * 0.7], [x + step * 0.35 + lean, y0 + drop]], '#fff1dd');
        }
      }
    }
    const fog = ctx.createLinearGradient(0, L.base - 40, 0, L.base + 25);
    fog.addColorStop(0, 'rgba(255,214,176,0)');
    fog.addColorStop(1, 'rgba(255,214,176,0.6)');
    ctx.fillStyle = fog;
    ctx.fillRect(0, L.base - 40, W, 65);
  }
}

const FIELD = pal('#6ea34a #8fbb4c #4d8a4c #e8b94a #f2d067 #3f7d5c #a9c456 #c97848 #8a6cba #dfa045 #5b9a58 #d9808c');

/** Patchwork over a surface. map(u, v) turns surface coordinates into picture coordinates. */
function drawFields(ctx, map, o) {
  const r = makeRng(o.seed);
  const V = [];
  for (let j = 0; j <= o.rows; j++) {
    V.push([]);
    for (let i = 0; i <= o.cols; i++) {
      const edge = j === 0 || j === o.rows;
      V[j].push([(i + (r() - 0.5) * 0.62 + (j % 2) * 0.3) / o.cols, (j + (edge ? 0 : (r() - 0.5) * 0.5)) / o.rows]);
    }
  }
  const at = (q, s, t) => map(lerp(lerp(q[0][0], q[1][0], s), lerp(q[3][0], q[2][0], s), t),
    lerp(lerp(q[0][1], q[1][1], s), lerp(q[3][1], q[2][1], s), t));
  let last = null;
  for (let j = 0; j < o.rows; j++) {
    for (let i = 0; i < o.cols; i++) {
      const q = [V[j][i], V[j][i + 1], V[j + 1][i + 1], V[j + 1][i]];
      let c = pick(o.palette || FIELD, r);
      if (c === last) c = pick(o.palette || FIELD, r);
      last = c;
      const [mx, my] = at(q, 0.5, 0.5);
      const near = 1 - Math.min(1, Math.hypot((mx - SUN.x) / 900, (my - 800) / 420));
      c = mix(tone(c, near * 0.34 - 0.13 + (r() - 0.5) * 0.12), HAZE, o.haze || 0);
      const n = 5;
      const ring = [];
      for (let k = 0; k < n; k++) ring.push(at(q, k / n, 0));
      for (let k = 0; k < n; k++) ring.push(at(q, 1, k / n));
      for (let k = 0; k < n; k++) ring.push(at(q, 1 - k / n, 1));
      for (let k = 0; k < n; k++) ring.push(at(q, 0, 1 - k / n));
      poly(ctx, ring, css(c));
      ctx.strokeStyle = css(c);
      ctx.lineWidth = 1.5;
      ctx.stroke();

      const a = at(q, 0, 0.5);
      const b = at(q, 1, 0.5);
      const d = at(q, 0.5, 0);
      const e = at(q, 0.5, 1);
      const wide = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const tall = Math.hypot(e[0] - d[0], e[1] - d[1]);
      const across = r() < 0.38;
      const lines = clamp(Math.round((across ? tall : wide) / o.gap), 2, 22);
      const lw = clamp(((across ? tall : wide) / lines) * 0.42, 1, 9);
      const hidden = q.every((_, k) => unseen(...at(q, k === 1 || k === 2 ? 1 : 0, k > 1 ? 1 : 0))) && unseen(mx, my) && unseen(...d) && unseen(...e);
      // Dark and light rows go into one path each: far fewer strokes, which matters for the draw time.
      for (let shade = 0; shade < 2 && !hidden; shade++) {
        ctx.beginPath();
        for (let k = shade; k < lines; k += 2) {
          const s = (k + 0.5) / lines;
          for (let m = 0; m <= 4; m++) {
            const p = across ? at(q, m / 4, s) : at(q, s, m / 4);
            if (m) ctx.lineTo(p[0], p[1]);
            else ctx.moveTo(p[0], p[1]);
          }
        }
        ctx.strokeStyle = css(tone(c, shade ? 0.24 : -0.27), 0.72);
        ctx.lineWidth = lw;
        ctx.stroke();
      }
      // Hedges on two sides of the patch.
      for (const side of [0, 1]) {
        if (r() < 0.3) continue;
        const L = side ? tall : wide;
        const size = o.hedge * lerp(0.8, 1.2, r());
        const count = Math.floor(L / (size * 1.25));
        for (let k = 0; k < count; k++) {
          const s = (k + 0.5) / count;
          const p = side ? at(q, 0, s) : at(q, s, 1);
          bush(ctx, p[0], p[1], size * lerp(0.65, 1.25, r()), r, o.haze || 0);
        }
      }
    }
  }
}

const LEAF = pal('#2f6a45 #3a7a48 #27594a #4c8640 #6c8c3a #b8722f');
function bush(ctx, x, y, s, r, haze) {
  const c = mix(pick(LEAF, r), HAZE, haze);
  if (unseen(x, y)) return;
  const dir = x < SUN.x ? 1 : -1;
  oval(ctx, x - dir * s * 0.5, y + s * 0.28, s * 0.95, s * 0.28, css(COOL, 0.3));
  oval(ctx, x, y - s * 0.22, s * 0.68, s * 0.6, css(tone(c, -0.28)));
  oval(ctx, x + dir * s * 0.17, y - s * 0.36, s * 0.42, s * 0.36, css(tone(c, 0.3)));
}

function tree(ctx, x, y, s, r, kind = 'round', leaf = null) {
  const c = leaf || pick(LEAF, r);
  const dir = x < SUN.x ? 1 : -1;
  oval(ctx, x - dir * s * 0.45, y, s * 0.75, s * 0.11, css(COOL, 0.35));
  poly(ctx, [[x - s * 0.06, y], [x - s * 0.035, y - s * 0.6], [x + s * 0.035, y - s * 0.6], [x + s * 0.06, y]], '#5a3a36');
  const tall = kind === 'poplar';
  const rx = tall ? s * 0.17 : s * 0.42;
  const ry = tall ? s * 0.62 : s * 0.4;
  const cy = y - s * (tall ? 0.78 : 0.72);
  oval(ctx, x, cy, rx, ry, css(tone(c, -0.42)));
  const n = tall ? 26 : 40;
  for (let i = 0; i < n; i++) {
    const a = r() * TAU;
    const d = Math.sqrt(r()) * 0.98;
    const px = x + Math.cos(a) * rx * d;
    const py = cy + Math.sin(a) * ry * d;
    const lit = (Math.cos(a) * dir * 0.7 - Math.sin(a) * 0.45) * d;
    oval(ctx, px, py, s * lerp(0.06, 0.13, r()), s * lerp(0.045, 0.085, r()),
      css(tone(c, clamp(lit * 0.55 + (r() - 0.5) * 0.24, -0.45, 0.55))), r() * 3);
  }
}

const RIVER = [[1052, 806, 7], [1010, 818, 12], [1100, 838, 22], [1130, 862, 30], [1010, 892, 36], [880, 926, 46],
  [905, 972, 62], [1060, 1018, 78], [1130, 1075, 98], [1040, 1150, 128], [950, 1240, 176], [900, 1400, 262]];
function riverAt(t) {
  const f = clamp(t, 0, 0.9999) * (RIVER.length - 1);
  const i = Math.floor(f);
  const u = f - i;
  const p = (k) => RIVER[clamp(k, 0, RIVER.length - 1)];
  const [a, b, c, d] = [p(i - 1), p(i), p(i + 1), p(i + 2)];
  return [0, 1, 2].map((k) => 0.5 * (2 * b[k] + (c[k] - a[k]) * u + (2 * a[k] - 5 * b[k] + 4 * c[k] - d[k]) * u * u
    + (3 * b[k] - a[k] - 3 * c[k] + d[k]) * u * u * u));
}
/**
 * A point on the river: t runs downstream, s runs from bank (-1) to bank (1). The width is laid
 * out level, as perspective shows it, so stretches that cross the view look thin.
 */
function riverPoint(t, s) {
  const [x, y, w] = riverAt(t);
  return [x + w * s, y];
}

function drawRiver(ctx) {
  const ribbon = (k) => {
    const L = [];
    const R = [];
    for (let i = 0; i <= 150; i++) {
      L.push(riverPoint(i / 150, -k));
      R.push(riverPoint(i / 150, k));
    }
    return L.concat(R.reverse());
  };
  poly(ctx, ribbon(1.16), '#3d6a4a');
  ctx.strokeStyle = '#3d6a4a';
  ctx.lineWidth = 7;
  ctx.stroke();
  poly(ctx, ribbon(1.08), '#e9bd86');
  ctx.strokeStyle = '#e9bd86';
  ctx.lineWidth = 3;
  ctx.stroke();
  const g = ctx.createLinearGradient(0, 806, 0, H);
  [[0, '#fff0bd'], [0.14, '#ffcf8c'], [0.34, '#f3a49a'], [0.58, '#a98fcb'], [0.8, '#5d86c4'], [1, '#2f5fa6']]
    .forEach(([t, c]) => g.addColorStop(t, c));
  ctx.save();
  poly(ctx, ribbon(1));
  ctx.clip();
  ctx.fillStyle = g;
  ctx.fillRect(0, 790, W, H - 790);
  const r = makeRng(31);
  const deep = pal('#2c5a9c #4a6db4 #7a6fb4 #3b7f9e');
  const lit = pal('#ffe6a8 #ffc592 #f7a7a6 #fff3cf');
  for (let i = 0; i < 1050; i++) {
    const t = Math.pow(r(), 0.62);
    const s = r() * 2 - 1;
    const [x, y] = riverPoint(t, s);
    const k = clamp((y - 800) / 550, 0.03, 1);
    const sunny = Math.exp(-Math.pow((x - SUN.x) / (60 + 190 * k), 2));
    const bright = r() < 0.25 + sunny * 0.6;
    const c = bright ? pick(lit, r) : pick(deep, r);
    oval(ctx, x, y, lerp(5, 64, k) * lerp(0.45, 1.15, r()), lerp(1, 7.5, k) * lerp(0.6, 1.15, r()), css(c, bright ? 0.72 : 0.42));
  }
  // Dark reflections of the banks.
  for (let i = 0; i < 230; i++) {
    const t = Math.pow(r(), 0.7);
    const side = r() < 0.5 ? -1 : 1;
    const [x, y] = riverPoint(t, side * lerp(0.8, 1, r()));
    const k = clamp((y - 800) / 550, 0.03, 1);
    oval(ctx, x, y, lerp(6, 46, k) * lerp(0.5, 1, r()), lerp(1.5, 8, k), css(pick(LEAF, r), 0.6));
  }
  ctx.restore();
}

/** Pebbles, reeds and bushes soften the river's edge. */
function drawBanks(ctx) {
  const r = makeRng(33);
  const items = [];
  for (let i = 0; i < 210; i++) {
    const t = lerp(0.42, 0.985, r());
    const side = r() < 0.5 ? -1 : 1;
    const [x, y, w] = riverAt(t);
    const k = clamp((y - 900) / 450, 0, 1);
    items.push([x + side * w * lerp(1.03, 1.17, r()), y, k, r()]);
  }
  items.sort((a, b) => a[1] - b[1]);
  for (const [x, y, k, kind] of items) {
    if (kind < 0.3) oval(ctx, x, y, lerp(3, 13, k), lerp(2, 7, k), css(tone(pick(pal('#c99a78 #a98a9c #f2d3a4 #8f7a94'), r), r() * 0.2)));
    else if (kind < 0.62) bush(ctx, x, y, lerp(8, 27, k) * lerp(0.7, 1.2, r()), r, 0);
    else {
      for (let j = 0; j < 7; j++) {
        const h = lerp(12, 54, k) * lerp(0.6, 1.1, r());
        const bx = x + (j - 3) * lerp(1.6, 5, k);
        stroke(ctx, [[bx, y + 2], [bx + (j - 3) * h * 0.06, y - h]], css(pick(pal('#3f7d45 #7da548 #2c6148 #c2bd58'), r)), lerp(1.6, 5, k));
        if (j % 3 === 1) oval(ctx, bx + (j - 3) * h * 0.06, y - h, lerp(1.6, 5, k), lerp(4, 13, k), '#8a4f35');
      }
    }
  }
}

/** Round hay bales with a lit end. */
function bale(ctx, x, y, s) {
  const dir = x < SUN.x ? 1 : -1;
  oval(ctx, x - dir * s * 0.6, y + s * 0.42, s * 1.3, s * 0.22, css(COOL, 0.36));
  oval(ctx, x - dir * s * 0.32, y, s * 0.62, s * 0.5, '#b5773f');
  ctx.fillStyle = '#d39a4a';
  ctx.fillRect(Math.min(x, x - dir * s * 0.45), y - s * 0.5, s * 0.45, s * 0.5);
  oval(ctx, x, y, s * 0.4, s * 0.5, '#ffe29a');
  oval(ctx, x, y, s * 0.24, s * 0.31, '#dfa04c');
  oval(ctx, x, y, s * 0.1, s * 0.13, '#ffe9b0');
}

/** A little sailing boat with a broken reflection. */
function drawBoat(ctx, x, y, s) {
  const r = makeRng(9);
  for (let i = 0; i < 16; i++) {
    const k = i / 16;
    oval(ctx, x + (r() - 0.5) * s * 0.3, y + s * (0.1 + k * 1.05), s * lerp(0.42, 0.1, k) * lerp(0.7, 1.2, r()), s * 0.034,
      i < 4 ? 'rgba(110,45,60,0.8)' : i % 3 ? 'rgba(255,240,214,0.75)' : 'rgba(224,80,62,0.75)');
  }
  poly(ctx, [[x - s * 0.04, y - s * 0.12], [x - s * 0.04, y - s * 1.12], [x + s * 0.5, y - s * 0.18]], '#fff3da');
  poly(ctx, [[x - s * 0.04, y - s * 0.62], [x - s * 0.04, y - s * 0.84], [x + s * 0.24, y - s * 0.6], [x + s * 0.32, y - s * 0.46]], '#e2503e');
  poly(ctx, [[x - s * 0.1, y - s * 0.14], [x - s * 0.1, y - s * 0.98], [x - s * 0.44, y - s * 0.2]], '#f4c9a8');
  poly(ctx, [[x - s * 0.5, y - s * 0.12], [x + s * 0.56, y - s * 0.12], [x + s * 0.38, y + s * 0.09], [x - s * 0.36, y + s * 0.09]], '#8f3345');
  poly(ctx, [[x - s * 0.5, y - s * 0.12], [x + s * 0.56, y - s * 0.12], [x + s * 0.51, y - s * 0.05], [x - s * 0.45, y - s * 0.05]], '#ffcf7a');
}

/* ---------- buildings ---------- */

function house(ctx, x, y, s, wall, roof) {
  const lit = x < SUN.x ? 1 : -1;
  const w = s;
  const h = s * 0.62;
  poly(ctx, [[x - w / 2, y], [x - w / 2, y - h], [x + w / 2, y - h], [x + w / 2, y]], css(tone(wall, -0.22)));
  const gx = x + (lit * w) / 4;
  poly(ctx, [[gx - w / 4, y], [gx - w / 4, y - h], [gx, y - h * 1.6], [gx + w / 4, y - h], [gx + w / 4, y]], css(tone(wall, 0.35)));
  poly(ctx, [[x - (lit * w) * 0.55, y - h * 0.95], [x - lit * w * 0.44, y - h * 1.66], [gx, y - h * 1.66], [gx - lit * w * 0.25, y - h * 0.95]], css(roof));
  poly(ctx, [[gx - w * 0.3, y - h * 0.9], [gx, y - h * 1.7], [gx + w * 0.3, y - h * 0.9], [gx + w * 0.22, y - h * 0.9], [gx, y - h * 1.46], [gx - w * 0.22, y - h * 0.9]], css(tone(roof, 0.3)));
  ctx.fillStyle = '#4a3a63';
  ctx.fillRect(gx - w * 0.06, y - h * 0.5, w * 0.12, h * 0.5);
  ctx.fillStyle = '#ffd36b';
  for (const k of [0.12, 0.3]) ctx.fillRect(x - lit * w * k - w * 0.045, y - h * 0.68, w * 0.09, h * 0.3);
}

function drawVillage(ctx) {
  const r = makeRng(64);
  const walls = pal('#f7e3c4 #f0cda4 #efd7d0 #ffe9c9');
  const roofs = pal('#c8503f #a83f4a #d9713f #8a4a6a');
  const spots = [[1262, 893, 32], [1310, 886, 36], [1452, 890, 38], [1504, 900, 34], [1238, 915, 38], [1290, 921, 44], [1412, 915, 48],
    [1476, 928, 50], [1548, 930, 44], [1344, 936, 50]];
  for (const [x, y, s] of spots.slice(0, 4)) house(ctx, x, y, s, pick(walls, r), pick(roofs, r));
  // Church.
  const c = hex('#f3dcc0');
  poly(ctx, [[1358, 908], [1358, 812], [1386, 812], [1386, 908]], css(tone(c, -0.2)));
  poly(ctx, [[1358, 908], [1358, 812], [1371, 812], [1371, 908]], css(tone(c, 0.4)));
  poly(ctx, [[1353, 814], [1372, 742], [1391, 814]], '#5d4a86');
  poly(ctx, [[1353, 814], [1372, 742], [1371, 814]], '#d98a86');
  oval(ctx, 1372, 832, 9, 9, '#5d4a86');
  oval(ctx, 1372, 832, 6.5, 6.5, '#fff4d4');
  ctx.fillStyle = '#4a3a63';
  ctx.fillRect(1366, 852, 11, 18);
  ctx.fillRect(1355, 810, 34, 4);
  for (const [x, y, s] of spots.slice(4)) {
    house(ctx, x, y, s, pick(walls, r), pick(roofs, r));
    bush(ctx, x + s * 0.7, y + 3, s * 0.42, r, 0);
  }
  for (let i = 0; i < 8; i++) tree(ctx, 1205 + i * 54 + r() * 20, 948 + r() * 10, 40 + r() * 16, r, i % 3 ? 'round' : 'poplar');
}

function drawWindmill(ctx, x, y, s) {
  poly(ctx, [[x - s * 0.24, y], [x - s * 0.15, y - s], [x + s * 0.15, y - s], [x + s * 0.24, y]], '#a97c86');
  poly(ctx, [[x, y], [x, y - s], [x + s * 0.15, y - s], [x + s * 0.24, y]], '#ffe3bb');
  poly(ctx, [[x - s * 0.19, y - s * 0.97], [x, y - s * 1.24], [x + s * 0.19, y - s * 0.97]], '#b3453f');
  ctx.fillStyle = '#54406c';
  ctx.fillRect(x - s * 0.05, y - s * 0.24, s * 0.12, s * 0.24);
  ctx.fillRect(x - s * 0.03, y - s * 0.62, s * 0.08, s * 0.12);
  for (let i = 0; i < 4; i++) {
    ctx.save();
    ctx.translate(x, y - s * 0.95);
    ctx.rotate(0.42 + (i * Math.PI) / 2);
    ctx.fillStyle = '#fff1d6';
    ctx.fillRect(s * 0.03, -s * 0.82, s * 0.17, s * 0.66);
    ctx.fillStyle = '#b5647a';
    for (let k = 0; k < 4; k++) ctx.fillRect(s * 0.03, -s * (0.82 - k * 0.17), s * 0.17, s * 0.045);
    ctx.fillStyle = '#54406c';
    ctx.fillRect(-s * 0.025, -s * 0.84, s * 0.05, s * 0.84);
    ctx.restore();
  }
}

/** A hill between a ridge line and a foot line, both functions of x. */
function hill(ctx, x0, x1, top, bot, o) {
  const pts = [];
  const n = 60;
  for (let i = 0; i <= n; i++) { const x = lerp(x0, x1, i / n); pts.push([x, top(x)]); }
  for (let i = n; i >= 0; i--) { const x = lerp(x0, x1, i / n); pts.push([x, bot(x)]); }
  ctx.save();
  poly(ctx, pts, '#4d8a4c');
  ctx.clip();
  drawFields(ctx, (u, v) => {
    const x = lerp(x0 - 60, x1 + 60, u) + (v - 0.4) * (o.shear || 0);
    return [x, lerp(top(x), bot(x), Math.pow(clamp(v, 0, 1), 1.35))];
  }, o);
  ctx.restore();
}

function drawLand(ctx) {
  // Valley floor, in perspective from the horizon to the bottom edge.
  drawFields(ctx, (u, v) => {
    const p = Math.pow(clamp(v, 0, 1), 1.9);
    return [SUN.x + (u - 0.5) * lerp(2300, 4200, p), 806 + p * 560];
  }, { rows: 8, cols: 13, seed: 41, gap: 9, hedge: 9, haze: 0.14 });
  drawRiver(ctx);
  drawBanks(ctx);
  drawBoat(ctx, 1088, 1092, 74);
  for (const [x, y, s] of [[640, 862, 13], [690, 872, 14], [588, 880, 15], [1020, 924, 17], [1088, 936, 19], [1150, 914, 16], [748, 1082, 27], [820, 1100, 29], [884, 1076, 25],
    [1240, 1190, 33], [1330, 1222, 36], [1262, 1254, 38]]) bale(ctx, x, y, s);

  const r = makeRng(90);
  const leftA = (x) => 812 + 150 * smooth((x - 120) / 640) - 26 * Math.sin(x / 130);
  hill(ctx, -10, 760, leftA, (x) => lerp(1000, leftA(x), smooth((x - 330) / 430)), { rows: 3, cols: 7, seed: 52, gap: 10, hedge: 13, haze: 0.08, shear: 90 });
  const rightA = (x) => 966 - 130 * smooth((x - 1180) / 520) + 14 * Math.sin(x / 90);
  hill(ctx, 1180, 1810, rightA, (x) => lerp(rightA(x), 1085, smooth((x - 1180) / 420)), { rows: 3, cols: 6, seed: 57, gap: 10, hedge: 13, haze: 0.05, shear: -80 });
  drawVillage(ctx);
  drawWindmill(ctx, 236, leftA(236) + 6, 74);
  for (const [x, s] of [[60, 60], [104, 74], [318, 58], [352, 46], [640, 44], [672, 52]]) tree(ctx, x, leftA(x) + 8, s, r, x === 104 || x === 318 ? 'poplar' : 'round');
  for (const [x, s] of [[1640, 62], [1682, 78], [1724, 66], [1770, 84]]) tree(ctx, x, rightA(x) + 8, s, r, x === 1682 || x === 1724 ? 'poplar' : 'round');

  const leftB = (x) => 975 + 215 * smooth((x + 60) / 800) - 16 * Math.sin(x / 85);
  hill(ctx, -10, 770, leftB, (x) => lerp(1340, leftB(x), smooth((x - 480) / 290)), { rows: 3, cols: 6, seed: 63, gap: 13, hedge: 20, shear: 150 });
  for (const [x, s] of [[46, 104], [128, 84], [418, 78], [474, 96], [560, 70], [706, 84], [748, 62]]) tree(ctx, x, leftB(x) + 12, s, r);
}

/** Warm light pooling under the sun and cool shade in the near corners. All edges fade out. */
function drawLandLight(ctx) {
  const pool = (x, y, rx, ry, stops, mode) => {
    ctx.save();
    ctx.globalCompositeOperation = mode;
    ctx.translate(x, y);
    ctx.scale(1, ry / rx);
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, rx);
    stops.forEach(([t, c]) => g.addColorStop(t, c));
    ctx.fillStyle = g;
    ctx.fillRect(-rx, -rx, rx * 2, rx * 2);
    ctx.restore();
  };
  pool(-60, 1190, 860, 400, [[0, 'rgba(92,84,168,0.72)'], [0.5, 'rgba(120,104,182,0.44)'], [1, 'rgba(160,140,200,0)']], 'multiply');
  pool(1880, 1120, 640, 330, [[0, 'rgba(104,92,172,0.6)'], [0.5, 'rgba(130,112,186,0.34)'], [1, 'rgba(160,140,200,0)']], 'multiply');
  pool(SUN.x, 1420, 800, 330, [[0, 'rgba(120,108,184,0.4)'], [1, 'rgba(160,140,200,0)']], 'multiply');
  pool(SUN.x - 10, 842, 680, 120, [[0, 'rgba(255,238,176,0.62)'], [0.5, 'rgba(255,210,140,0.26)'], [1, 'rgba(255,196,130,0)']], 'source-over');
}

/* ---------- foreground ---------- */

function drawLavender(ctx) {
  const top = lavenderTop;
  const r = makeRng(120);
  for (const [x, s, k] of [[1716, 118, 'poplar'], [1764, 140, 'poplar'], [1500, 92, 'round']]) tree(ctx, x, top(x) + 14, s, r, k);
  house(ctx, 1628, top(1628) + 14, 92, hex('#f7dfbd'), hex('#c4513f'));
  tree(ctx, 1560, top(1560) + 14, 80, r, 'round', hex('#c9822f'));
  const pts = [[1030, H + 20]];
  for (let x = 1030; x <= W + 10; x += 12) pts.push([x, top(x)]);
  pts.push([W + 10, H + 10]);
  ctx.save();
  poly(ctx, pts, '#4a6a48');
  ctx.clip();
  for (let i = 0; i < 420; i++) {
    const x = lerp(1040, W, r());
    const y = lerp(top(x), H + 10, r());
    const s = lerp(5, 17, clamp((y - 1100) / 250, 0, 1));
    oval(ctx, x, y, s, s * 0.45, css(pick(pal('#6f9450 #355a4c #86a556 #2d4a50 #a08a58'), r), 0.85), -0.3);
  }
  // Rows fan out from a point beyond the crest.
  const puffs = [];
  const tones = pal('#6a48a8 #8a63c6 #a980d8 #5a3f94 #c79be4');
  for (let i = -14; i <= 13; i++) {
    for (let d = 0; d < 1; d += 0.028) {
      const p = Math.pow(d, 1.7);
      const x = 1590 + i * lerp(24, 116, p) + Math.sin(d * 5) * 14;
      const y = 1090 + p * 290;
      puffs.push([x, y + Math.abs(i) * 1.5, lerp(7, 34, p), i]);
    }
  }
  puffs.sort((a, b) => a[1] - b[1]);
  for (const [x, y, s] of puffs) {
    if (y < top(x) - 10) continue;
    const c = pick(tones, r);
    oval(ctx, x + s * 0.4, y + s * 0.35, s, s * 0.42, 'rgba(40,40,80,0.5)');
    oval(ctx, x, y, s * 0.86, s * 0.6, css(tone(c, -0.18)));
    oval(ctx, x - s * 0.25, y - s * 0.22, s * 0.46, s * 0.3, css(tone(c, 0.3 + r() * 0.2)));
  }
  ctx.restore();
}

function flower(ctx, x, y, s, kind, r) {
  const rot = r() * 2;
  if (kind === 'poppy') {
    const c = pick(pal('#e23b2e #f0552f #cf2b3a'), r);
    for (let i = 0; i < 4; i++) {
      const a = rot + (i * TAU) / 4;
      oval(ctx, x + Math.cos(a) * s * 0.42, y + Math.sin(a) * s * 0.3, s * 0.56, s * 0.44, css(tone(c, i % 2 ? 0.16 : -0.1)), a);
    }
    oval(ctx, x, y, s * 0.24, s * 0.19, '#3a2145');
  } else {
    const c = hex(kind === 'daisy' ? '#fff4e0' : '#4f74d9');
    for (let i = 0; i < 8; i++) {
      const a = rot + (i * TAU) / 8;
      oval(ctx, x + Math.cos(a) * s * 0.52, y + Math.sin(a) * s * 0.4, s * 0.36, s * 0.17, css(tone(c, i % 2 ? 0 : -0.14)), a);
    }
    oval(ctx, x, y, s * 0.28, s * 0.23, kind === 'daisy' ? '#f5b52e' : '#26307e');
  }
}

function drawMeadow(ctx) {
  const top = meadowTop;
  const r = makeRng(140);
  const pts = [[-10, H + 10]];
  for (let x = -10; x <= 800; x += 12) pts.push([x, top(x)]);
  const g = ctx.createLinearGradient(0, 1130, 0, H);
  g.addColorStop(0, '#6f9a3f');
  g.addColorStop(1, '#1f4a3c');
  poly(ctx, pts, g);
  const greens = pal('#3f7d3f #86ab44 #255b43 #b9c455 #1c4a40 #5d9447 #e0cf6c');
  const things = [];
  for (let i = 0; i < 1000; i++) { const x = r() * 800; things.push([x, lerp(top(x), H + 30, Math.pow(r(), 0.9)), 0]); }
  for (let i = 0; i < 118; i++) { const x = r() * 760; things.push([x, lerp(top(x) + 4, H + 5, r()), r() < 0.56 ? 'poppy' : r() < 0.55 ? 'daisy' : 'corn']); }
  things.sort((a, b) => a[1] - b[1]);
  for (const [x, y, kind] of things) {
    const k = clamp((y - 1140) / 210, 0, 1);
    if (!kind) {
      const h = lerp(16, 62, k) * lerp(0.6, 1.2, r());
      const w = lerp(2.5, 6.5, k);
      const lean = (r() - 0.35) * h * 0.7;
      ctx.fillStyle = css(tone(pick(greens, r), (r() - 0.6) * 0.3));
      ctx.beginPath();
      ctx.moveTo(x - w, y);
      ctx.quadraticCurveTo(x, y - h * 0.6, x + lean, y - h);
      ctx.quadraticCurveTo(x + w, y - h * 0.5, x + w, y);
      ctx.fill();
    } else flower(ctx, x, y - lerp(8, 34, k), lerp(9, 33, k) * lerp(0.75, 1.15, r()), kind, r);
  }
}

/* ---------- balloons ---------- */

// The envelope is a sphere down to ARC radians from the crown, then a cone to the mouth.
const ARC = 2.3;
const MOUTH = 0.2;
const CONE = (Math.sin(ARC) - MOUTH) / -Math.cos(ARC);
function profile(v) {
  const s = v * (ARC + CONE);
  if (s <= ARC) return [Math.sin(s), -Math.cos(s), s];
  const d = s - ARC;
  return [Math.sin(ARC) + Math.cos(ARC) * d, -Math.cos(ARC) + Math.sin(ARC) * d, ARC];
}

/**
 * One balloon. `paint(g, b)` gives the colour of gore g, band b. `shift(g)` slides the bands along
 * a gore edge, which turns plain rings into chevrons or a spiral.
 */
function balloon(ctx, o) {
  const { x, y, R, gores: G, bands: B } = o;
  const tilt = o.tilt === undefined ? 0.16 : o.tilt;
  const haze = o.haze || 0;
  const r = makeRng(Math.round(x * 7 + y));
  const shift = o.shift || (() => 0);
  const pt = (phi, v) => {
    const [pr, py] = profile(clamp(v, 0, 1));
    return [x + R * pr * Math.sin(phi), y + R * (py - tilt * pr * Math.cos(phi))];
  };
  const ld = Math.hypot(SUN.x - x, SUN.y - y) || 1;
  const L = [((SUN.x - x) / ld) * 0.72, ((SUN.y - y) / ld) * 0.5, 0.36];
  const light = (phi, v) => {
    const th = profile(clamp(v, 0, 1))[2];
    const d = Math.sin(phi) * Math.sin(th) * L[0] - Math.cos(th) * L[1] + Math.cos(phi) * Math.sin(th) * L[2];
    return clamp(d, -0.6, 1);
  };
  const lit = (c, phi, v) => {
    const d = light(phi, v);
    const k = d > 0.34 ? (d - 0.34) * 0.4 : (d - 0.34) * 0.78;
    return mix(tone(c, clamp(k + (r() - 0.5) * 0.06, -0.6, 0.24)), HAZE, haze);
  };
  const patch = (f0, f1, vL0, vR0, vL1, vR1, fill) => {
    const pts = [];
    const n = R > 60 ? 3 : 2;
    for (let i = 0; i <= n; i++) pts.push(pt(f0, lerp(vL0, vL1, i / n)));
    for (let i = n; i >= 0; i--) pts.push(pt(f1, lerp(vR0, vR1, i / n)));
    poly(ctx, pts, fill);
    ctx.strokeStyle = fill;
    ctx.lineWidth = 1;
    ctx.stroke();
  };
  const phiOf = (g) => -Math.PI / 2 + (Math.PI * g) / G;

  // Inside of the mouth, seen from below.
  const [mr, my] = profile(1);
  oval(ctx, x, y + my * R, mr * R, Math.max(2, mr * R * 0.3), '#7a2f3a');
  oval(ctx, x, y + my * R, mr * R * 0.7, Math.max(1, mr * R * 0.18), '#ffc04d');

  for (let b = -G; b < B + G; b++) {
    for (let g = 0; g < G; g++) {
      const a0 = (b + shift(g)) / B;
      const b0 = (b + shift(g + 1)) / B;
      const a1 = a0 + 1 / B;
      const b1 = b0 + 1 / B;
      if ((a1 <= 0 && b1 <= 0) || (a0 >= 1 && b0 >= 1)) continue;
      const f0 = phiOf(g);
      const f1 = phiOf(g + 1);
      patch(f0, f1, a0, b0, a1, b1, css(lit(o.paint(g, b), (f0 + f1) / 2, (a0 + b1) / 2)));
    }
  }
  if (o.motif) o.motif({ ctx, pt, lit, phiOf, G, B, R });

  // Each gore bulges between its seams: a dark seam and a pale crest.
  if (R > 40) {
    for (let g = 1; g < G; g++) {
      const seam = [];
      const crest = [];
      for (let i = 0; i <= 24; i++) {
        seam.push(pt(phiOf(g), i / 24));
        crest.push(pt(phiOf(Math.min(G, g + 0.42)), i / 24));
      }
      stroke(ctx, seam, css(COOL, 0.4), Math.max(0.8, R * 0.009 * Math.cos(phiOf(g) * 0.92)));
      if (g < G - 1) stroke(ctx, crest, css(WARM, 0.13), Math.max(1.5, ((R * 2.2) / G) * Math.cos(phiOf(g + 0.5)) * 0.4));
    }
  }
  // Burner light through the cloth near the mouth, and a rim of sun.
  ctx.save();
  const shell = [];
  for (let i = 0; i <= 30; i++) shell.push(pt(-Math.PI / 2, i / 30));
  for (let i = 30; i >= 0; i--) shell.push(pt(Math.PI / 2, i / 30));
  poly(ctx, shell);
  ctx.clip();
  const g1 = ctx.createRadialGradient(x, y + R * 1.25, 0, x, y + R * 1.3, R * 0.62);
  g1.addColorStop(0, 'rgba(255,208,100,0.62)');
  g1.addColorStop(1, 'rgba(255,170,80,0)');
  ctx.fillStyle = g1;
  ctx.fillRect(x - R, y, R * 2, R * 1.5);
  const hx = x + L[0] * R * 0.8;
  const hy = y - R * 0.28;
  const g2 = ctx.createRadialGradient(hx, hy, 0, hx, hy, R * 0.55);
  g2.addColorStop(0, 'rgba(255,246,214,0.42)');
  g2.addColorStop(1, 'rgba(255,240,200,0)');
  ctx.fillStyle = g2;
  ctx.fillRect(x - R, y - R * 1.1, R * 2, R * 2);
  ctx.restore();

  drawBasket(ctx, o, x, y + my * R, r, haze);
}

function drawBasket(ctx, o, x, my, r, haze) {
  const { R } = o;
  const mr = MOUTH * R;
  const c = (s, k = 0) => css(mix(tone(hex(s), k), HAZE, haze));
  const bw = R * 0.15;
  const by = my + R * 0.4;
  const bh = R * 0.22;
  const dir = x < SUN.x ? 1 : -1;
  for (const k of [-1, -0.45, 0.45, 1]) stroke(ctx, [[x + mr * k, my], [x + bw * k, by]], c('#4a3452'), Math.max(1, R * 0.012));
  if (R > 60) {
    // Skirt, burner flame and passengers.
    for (let i = 0; i < 6; i++) {
      const a = x - mr + (mr * 2 * i) / 6;
      poly(ctx, [[a, my - 1], [a + mr / 3, my - 1], [a + mr / 3 - mr * 0.03, my + R * 0.075], [a + mr / 6, my + R * 0.1], [a + mr * 0.03, my + R * 0.075]],
        css(mix(tone(i % 2 ? o.trim[0] : o.trim[1], (dir > 0 ? i - 3 : 2 - i) * 0.08), HAZE, haze)));
    }
    oval(ctx, x, my + R * 0.15, R * 0.034, R * 0.1, '#ff9a3c');
    oval(ctx, x, my + R * 0.175, R * 0.018, R * 0.06, '#fff3b0');
    ctx.fillStyle = c('#6b6484');
    ctx.fillRect(x - R * 0.05, my + R * 0.235, R * 0.1, R * 0.03);
    const coats = pal('#d9413f #2f7fb8 #f0b83c #4f9a5c');
    const n = R > 120 ? 3 : 2;
    for (let i = 0; i < n; i++) {
      const px = x + ((i + 0.5) / n - 0.5) * bw * 1.75;
      const s = R * 0.036;
      oval(ctx, px, by - s * 0.4, s * 1.15, s * 1.7, css(mix(coats[(i + Math.round(x)) % 4], HAZE, haze)));
      oval(ctx, px, by - s * 2.5, s * 0.82, s * 0.95, c('#e8ab84'));
      oval(ctx, px - dir * s * 0.2, by - s * 3, s * 0.85, s * 0.6, c('#4a2f3a'));
    }
  }
  poly(ctx, [[x - bw, by], [x + bw, by], [x + bw * 0.86, by + bh], [x - bw * 0.86, by + bh]], c('#9a5f38', -0.1));
  if (R > 60) {
    const nx = 8;
    const ny = 4;
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        const w = lerp(bw, bw * 0.86, j / ny);
        const side = ((i + 0.5) / nx - 0.5) * dir;
        ctx.fillStyle = c((i + j) % 2 ? '#d99a55' : '#8f5636', clamp(side * 0.7 + (r() - 0.5) * 0.1, -0.4, 0.4));
        ctx.fillRect(x - w + (2 * w * i) / nx, by + (bh * j) / ny, (2 * w) / nx, bh / ny);
      }
    }
  }
  ctx.fillStyle = c('#5e3530');
  ctx.fillRect(x - bw * 1.07, by - R * 0.012, bw * 2.14, Math.max(2, R * 0.034));
}

/* Patterns that sit on top of the plain gores. */

function diamonds(colA, colB, from, to, step, wide = 2) {
  return ({ ctx, pt, lit, phiOf, G, B }) => {
    let row = 0;
    for (let b = from; b < to; b += step, row++) {
      for (let g = -(row % 2) * (wide / 2); g < G; g += wide) {
        const mid = g + wide / 2;
        const v0 = b / B;
        const v1 = (b + step * 2) / B;
        const vm = (v0 + v1) / 2;
        for (const [k, c] of [[1, colA], [0.52, colB]]) {
          const F = (q) => phiOf(clamp(mid + (q * k * wide) / 2, 0, G));
          const v = (q) => lerp(vm, q, k);
          poly(ctx, [pt(F(0), v(v0)), pt(F(0.5), (v(v0) + vm) / 2), pt(F(1), vm), pt(F(0.5), (v(v1) + vm) / 2), pt(F(0), v(v1)),
            pt(F(-0.5), (v(v1) + vm) / 2), pt(F(-1), vm), pt(F(-0.5), (v(v0) + vm) / 2)], css(lit(c, F(0), vm)));
          if (k === 1) {
            // Covers the hairline between neighbours.
            ctx.strokeStyle = ctx.fillStyle;
            ctx.lineWidth = 1.5;
            ctx.stroke();
          }
        }
      }
    }
  };
}

function scales(cols, rows) {
  return ({ ctx, pt, lit, phiOf, G }) => {
    for (let j = rows - 1; j >= 0; j--) {
      const v0 = 0.04 + (j / rows) * 0.93;
      const h = 1.55 / rows;
      for (let g = -(j % 2) * 0.5; g < G; g++) {
        const base = cols[Math.min(cols.length - 1, Math.floor((j / rows) * cols.length))];
        for (const [k, c] of [[1, tone(base, -0.3)], [0.8, base], [0.42, hex('#ffd75e')]]) {
          const pts = [];
          for (let i = 0; i <= 10; i++) {
            const a = (i / 10) * Math.PI;
            pts.push(pt(phiOf(clamp(g + 0.5 + Math.cos(a) * 0.5 * k, 0, G)), v0 + Math.pow(Math.sin(a), 0.8) * h * k));
          }
          poly(ctx, pts, css(lit(c, phiOf(clamp(g + 0.5, 0, G)), v0)));
        }
      }
    }
  };
}

function drawBalloons(ctx) {
  const tri = (g, p) => Math.abs((((g % p) + p) % p) - p / 2);
  const mod = (n, m) => ((n % m) + m) % m;
  const P = (s) => pal(s);

  // Far away, softened by haze.
  const far = [[742, 690, 19, '#d9483f #ffe3a6'], [1262, 668, 22, '#3a7fc0 #fff0cf'], [1190, 716, 13, '#8a4fa8 #ffd06a'], [905, 726, 13, '#e0703a #fff0cf'],
    [1470, 706, 17, '#e0563f #ffd06a'], [388, 716, 16, '#2f8f8a #ffe3a6'], [1222, 506, 30, '#c23f6a #ffcf6a'], [820, 505, 36, '#2f8fa0 #ffe9bd']];
  for (const [x, y, R, c] of far) {
    const cs = P(c);
    balloon(ctx, { x, y, R, gores: R > 25 ? 8 : 6, bands: 5, haze: 0.2, trim: cs, paint: (g) => cs[g % 2] });
  }

  const berry = P('#7b3fa0 #ffcf4d #e0457b #ffe9bd');
  balloon(ctx, { x: 166, y: 560, R: 92, gores: 10, bands: 11, haze: 0.05, trim: [berry[0], berry[1]], paint: (g, b) => ((g + b) % 2 ? berry[b % 4 > 1 ? 2 : 0] : berry[1]) });

  const candy = P('#e23f3a #fff0d2 #f59a35 #fff0d2');
  balloon(ctx, { x: 1012, y: 296, R: 84, gores: 12, bands: 10, haze: 0.04, trim: [candy[0], candy[1]], shift: (g) => g * 0.62, paint: (g, b) => candy[mod(b, 4)] });

  const sea = P('#1f5fa8 #1f8fa8 #35b39a #8ccf6a');
  balloon(ctx, { x: 1636, y: 560, R: 108, gores: 11, bands: 8, haze: 0.03, trim: [sea[1], hex('#ffd75e')], paint: () => sea[0], motif: scales(sea, 11) });

  const coral = P('#f7ead0 #1f8a94 #f2664b #ffc64f #14566e');
  balloon(ctx, { x: 1376, y: 268, R: 172, gores: 16, bands: 18, tilt: 0.2, trim: [coral[1], coral[2]],
    paint: (g, b) => (b < 3 ? coral[g % 2 ? 4 : 1] : b === 3 || b === 13 ? coral[3] : b > 13 ? coral[g % 2 ? 1 : 4] : coral[0]),
    motif: diamonds(coral[2], coral[1], 4, 11, 2.25) });

  const rain = P('#d92f45 #f2603a #f9a02f #ffd84f #6fbf5a #1f9a94 #2a62c0 #7a3bb0');
  const cream = hex('#fff0d0');
  balloon(ctx, { x: 556, y: 338, R: 258, gores: 24, bands: 22, tilt: 0.18, trim: [rain[0], rain[3]], shift: (g) => tri(g, 6) * 0.95 - 1.5,
    paint: (g, b) => (mod(b, 3) === 2 ? cream : rain[mod(Math.floor(b / 3), 8)]) });
}

/** Paint the picture. Coordinates are scaled, so any 4:3 size gives the same image. */
function draw(ctx, w, h) {
  ctx.save();
  ctx.scale(w / W, h / H);
  // An opaque ground first, so no soft edge can leave a see-through pixel.
  ctx.fillStyle = '#4d8a4c';
  ctx.fillRect(0, 0, W, H);
  ctx.beginPath();
  ctx.rect(0, 0, W, H);
  ctx.clip();
  ctx.lineJoin = 'bevel';
  ctx.lineCap = 'butt';
  drawSky(ctx);
  drawClouds(ctx);
  drawBirds(ctx);
  ctx.lineCap = 'butt';
  drawMountains(ctx);
  drawLand(ctx);
  drawLandLight(ctx);
  drawBalloons(ctx);
  drawLavender(ctx);
  drawMeadow(ctx);
  ctx.restore();
}

export default { id: 'balloons', title: 'Balloon festival', draw };
