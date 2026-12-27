/**
 * Palette choice from patch colours.
 *
 * Patches are first counted in fine colour bins. A bin's say grows much slower than its size, so
 * a small vivid thing is not outvoted by a large dull field. Bins are then joined pairwise,
 * cheapest first (Ward), which keeps far-off colours apart to the very end.
 */

import { plainOklab } from './space.js';

const BIN = 0.026;

/** 1 / HUE_GUARD is the squared tint difference at which a palette join costs double. */
const HUE_GUARD = 1 / (0.09 * 0.09);

/** Colour distance squared between entries of two flat L,a,b lists. */
function gap2(p, i, q, j) {
  const dL = p[i * 3] - q[j * 3];
  const dA = p[i * 3 + 1] - q[j * 3 + 1];
  const dB = p[i * 3 + 2] - q[j * 3 + 2];
  return dL * dL + dA * dA + dB * dB;
}

/** Squared distance as the eye judges two paints: the smaller of this space's and plain OKLab's. */
function lookAlike2(p, i, q, j) {
  const plainP = plainOklab([p[i * 3], p[i * 3 + 1], p[i * 3 + 2]]);
  const plainQ = plainOklab([q[j * 3], q[j * 3 + 1], q[j * 3 + 2]]);
  return Math.min(gap2(p, i, q, j), gap2(plainP, 0, plainQ, 0));
}

/** Does paint i of `p` look clearly different from every entry of `pal`? */
export function standsOut(p, i, pal, minGap) {
  for (let k = 0; k < pal.length / 3; k++) if (lookAlike2(p, i, pal, k) < minGap * minGap) return false;
  return true;
}

/** Index of the palette entry closest to colour i. */
export function nearestColor(colors, i, pal) {
  let best = 0;
  let bestD = Infinity;
  for (let k = 0; k < pal.length / 3; k++) {
    const d = gap2(colors, i, pal, k);
    if (d < bestD) { bestD = d; best = k; }
  }
  return best;
}

/** Count colours in small cubes. Returns mean colour and tempered weight of every used cube. */
function binColors(mean, area, power, noiseFloor) {
  const map = new Map();
  const acc = [];
  const count = area.length;
  for (let i = 0; i < count; i++) {
    const key = Math.floor(mean[i * 3] / BIN) * 40000
      + Math.floor(mean[i * 3 + 1] / BIN + 100) * 200 + Math.floor(mean[i * 3 + 2] / BIN + 100);
    let e = map.get(key);
    if (e === undefined) {
      e = acc.length / 4;
      map.set(key, e);
      acc.push(0, 0, 0, 0);
    }
    const w = area[i];
    acc[e * 4] += mean[i * 3] * w;
    acc[e * 4 + 1] += mean[i * 3 + 1] * w;
    acc[e * 4 + 2] += mean[i * 3 + 2] * w;
    acc[e * 4 + 3] += w;
  }
  const bins = acc.length / 4;
  const color = new Float64Array(bins * 3);
  const weight = new Float64Array(bins);
  for (let e = 0; e < bins; e++) {
    const w = acc[e * 4 + 3];
    for (let j = 0; j < 3; j++) color[e * 3 + j] = acc[e * 4 + j] / w;
    // A lone patch is often an edge blend, so it gets much less than its tempered share.
    weight[e] = Math.pow(w, power) * (w / (w + noiseFloor));
  }
  return { color, weight, bins };
}

/** Join bins until there are at most `maxColors` and no two are closer than `minGap`. */
function wardJoin(color, weight, bins, maxColors, minGap) {
  const alive = new Uint8Array(bins).fill(1);
  const near = new Int32Array(bins).fill(-1);
  const nearCost = new Float64Array(bins).fill(Infinity);
  const c = color.slice();
  const w = weight.slice();
  // Plain Ward lets a small blue thing melt into greys of the same lightness. Joins across a
  // clear change of hue therefore cost several times more than joins of light and shade.
  const cost = (i, j) => {
    const dL = c[i * 3] - c[j * 3];
    const dA = c[i * 3 + 1] - c[j * 3 + 1];
    const dB = c[i * 3 + 2] - c[j * 3 + 2];
    const tint = dA * dA + dB * dB;
    return (w[i] * w[j]) / (w[i] + w[j]) * (dL * dL + tint) * (1 + tint * HUE_GUARD);
  };
  const search = (i) => {
    near[i] = -1;
    nearCost[i] = Infinity;
    for (let j = 0; j < bins; j++) {
      if (j === i || !alive[j]) continue;
      const v = cost(i, j);
      if (v < nearCost[i]) { nearCost[i] = v; near[i] = j; }
    }
  };
  for (let i = 0; i < bins; i++) search(i);
  let left = bins;
  while (left > 1) {
    let a = -1;
    let b = -1;
    if (left > maxColors) {
      let best = Infinity;
      for (let i = 0; i < bins; i++) if (alive[i] && nearCost[i] < best) { best = nearCost[i]; a = i; }
      b = near[a];
    } else {
      let best = minGap * minGap;
      for (let i = 0; i < bins; i++) {
        if (!alive[i]) continue;
        for (let j = i + 1; j < bins; j++) {
          if (!alive[j]) continue;
          const d = lookAlike2(c, i, c, j);
          if (d < best) { best = d; a = i; b = j; }
        }
      }
      if (a < 0) break;
    }
    const t = w[a] + w[b];
    for (let j = 0; j < 3; j++) c[a * 3 + j] = (c[a * 3 + j] * w[a] + c[b * 3 + j] * w[b]) / t;
    w[a] = t;
    alive[b] = 0;
    left--;
    search(a);
    for (let i = 0; i < bins; i++) {
      if (!alive[i] || i === a) continue;
      if (near[i] === a || near[i] === b) search(i);
      else {
        const v = cost(i, a);
        if (v < nearCost[i]) { nearCost[i] = v; near[i] = a; }
      }
    }
  }
  const out = [];
  for (let i = 0; i < bins; i++) if (alive[i]) out.push(c[i * 3], c[i * 3 + 1], c[i * 3 + 2]);
  return Float64Array.from(out);
}

/** Move palette entries to the weighted mean of what they serve, without letting two collide. */
export function refinePalette(pal, color, weight, rounds, minGap) {
  const k = pal.length / 3;
  let cur = pal;
  for (let round = 0; round < rounds; round++) {
    const sum = new Float64Array(k * 4);
    for (let i = 0; i < weight.length; i++) {
      const c = nearestColor(color, i, cur);
      const w = weight[i];
      sum[c * 4] += color[i * 3] * w;
      sum[c * 4 + 1] += color[i * 3 + 1] * w;
      sum[c * 4 + 2] += color[i * 3 + 2] * w;
      sum[c * 4 + 3] += w;
    }
    const next = cur.slice();
    for (let c = 0; c < k; c++) {
      if (sum[c * 4 + 3] === 0) continue;
      const old = [next[c * 3], next[c * 3 + 1], next[c * 3 + 2]];
      for (let j = 0; j < 3; j++) next[c * 3 + j] = sum[c * 4 + j] / sum[c * 4 + 3];
      for (let o = 0; o < k; o++) {
        if (o !== c && lookAlike2(next, c, next, o) < minGap * minGap) { next.set(old, c * 3); break; }
      }
    }
    cur = next;
  }
  return cur;
}

/**
 * @param {Float32Array} mean L,a,b per patch
 * @param {Float64Array} area pixels per patch
 * @param {{colors: number, minGap: number, power: number, noiseFloor: number}} opts
 * @returns {Float64Array} L,a,b per palette entry
 */
export function choosePalette(mean, area, { colors, minGap, power, noiseFloor }) {
  let { color, weight, bins } = binColors(mean, area, power, noiseFloor);
  const LIMIT = 1400;
  if (bins > LIMIT) {
    // Pure noise can fill thousands of bins; the heaviest are plenty and keep this step quick.
    const order = Array.from({ length: bins }, (_, i) => i)
      .sort((p, q) => weight[q] - weight[p] || p - q).slice(0, LIMIT).sort((p, q) => p - q);
    const c = new Float64Array(LIMIT * 3);
    const w = new Float64Array(LIMIT);
    order.forEach((e, i) => { w[i] = weight[e]; c.set(color.subarray(e * 3, e * 3 + 3), i * 3); });
    color = c;
    weight = w;
    bins = LIMIT;
  }
  const start = wardJoin(color, weight, bins, colors, minGap);
  return refinePalette(start, color, weight, 6, minGap);
}
