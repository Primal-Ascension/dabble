/**
 * Superpixels: small, compact, evenly coloured patches that follow edges (SLIC).
 * Everything later is built from these.
 */
import { randomSource, relabelComponents } from './grid.js';

/** One pass of a 1-2-1 blur in both directions, in place. */
export function blurPlane(src, width, height) {
  const row = new Float32Array(width);
  for (let y = 0; y < height; y++) {
    const line = y * width;
    let prev = src[line];
    for (let x = 0; x < width; x++) {
      const cur = src[line + x];
      const next = x + 1 < width ? src[line + x + 1] : cur;
      src[line + x] = 0.25 * (prev + next) + 0.5 * cur;
      prev = cur;
    }
  }
  row.set(src.subarray(0, width));
  for (let y = 0; y < height; y++) {
    const line = y * width;
    const below = y + 1 < height ? line + width : line;
    for (let x = 0; x < width; x++) {
      const cur = src[line + x];
      src[line + x] = 0.25 * (row[x] + src[below + x]) + 0.5 * cur;
      row[x] = cur;
    }
  }
}

/** Hexagonal seeds with jitter: flat areas become pebbles, not a visible lattice. */
function scatter(width, height, step, keep) {
  const rows = Math.max(1, Math.round(height / (step * 0.93)));
  const cols = Math.max(1, Math.round(width / (step / 0.93)));
  const random = randomSource(rows * cols);
  const cw = width / cols;
  const ch = height / rows;
  const x = [];
  const y = [];
  for (let r = 0; r < rows; r++) {
    for (let q = 0; q < cols; q++) {
      const sx = Math.min(width - 1, Math.max(0, (q + (r & 1 ? 0.75 : 0.25) + (random() - 0.5) * 0.45) * cw));
      const sy = Math.min(height - 1, Math.max(0, (r + 0.5 + (random() - 0.5) * 0.45) * ch));
      if (keep && !keep((sy | 0) * width + (sx | 0))) continue;
      x.push(sx);
      y.push(sy);
    }
  }
  return { x, y };
}

/**
 * @param {{L: Float32Array, A: Float32Array, B: Float32Array}} planes
 * @param {number} atomArea wanted pixels per superpixel
 * @param {number} softness colour difference that weighs as much as one cell of distance;
 *   higher gives rounder patches, lower gives patches that hug edges
 * @param {number} rounds how often the centres are placed anew
 * @param {(share: number) => void} [onStep] called after every round with the share of work done
 * @param {{area: number, inside: (pixel: number) => boolean} | null} [fine] a part of the picture
 *   that gets smaller superpixels, and their size
 * @returns {{labels: Int32Array, count: number}}
 */
export function buildAtoms({ L, A, B }, width, height, atomArea, softness, rounds, onStep = () => {}, fine = null) {
  const n = width * height;
  const step = Math.sqrt(atomArea);
  const seeds = scatter(width, height, step, fine && ((p) => !fine.inside(p)));
  const usual = seeds.x.length;
  if (fine) {
    const more = scatter(width, height, Math.sqrt(fine.area), fine.inside);
    for (let i = 0; i < more.x.length; i++) {
      seeds.x.push(more.x[i]);
      seeds.y.push(more.y[i]);
    }
  }
  // On a picture of a few pixels both sorts of seed can miss their own part.
  if (fine && seeds.x.length === 0) return buildAtoms({ L, A, B }, width, height, atomArea, softness, rounds, onStep);
  const k = seeds.x.length;
  const cx = Float32Array.from(seeds.x);
  const cy = Float32Array.from(seeds.y);
  const cL = new Float32Array(k);
  const cA = new Float32Array(k);
  const cB = new Float32Array(k);
  for (let c = 0; c < k; c++) {
    const p = (cy[c] | 0) * width + (cx[c] | 0);
    cL[c] = L[p];
    cA[c] = A[p];
    cB[c] = B[p];
  }

  const labels = new Int32Array(n);
  const dist = new Float32Array(n);
  const reach = Math.ceil(step * 1.25);
  const wc = 1 / (softness * softness);
  const wsUsual = 1 / (step * step);
  const wsFine = fine ? 1 / fine.area : wsUsual;
  const sum = new Float64Array(k * 6);
  for (let round = 0; round < rounds; round++) {
    // Early rounds only place the centres, so every other row is enough for them.
    const last = round === rounds - 1;
    onStep(round / rounds);
    const skip = last ? 1 : 2;
    dist.fill(1e30);
    for (let c = 0; c < k; c++) {
      const mx = cx[c];
      const my = cy[c];
      const mL = cL[c];
      const mA = cA[c];
      const mB = cB[c];
      const ws = c < usual ? wsUsual : wsFine;
      const x0 = Math.max(0, Math.ceil(mx - reach));
      const x1 = Math.min(width - 1, Math.floor(mx + reach));
      let y0 = Math.max(0, Math.ceil(my - reach));
      if (!last && ((y0 ^ round) & 1)) y0++;
      const y1 = Math.min(height - 1, Math.floor(my + reach));
      for (let y = y0; y <= y1; y += skip) {
        const dy = y - my;
        const dyw = dy * dy * ws;
        for (let x = x0, p = y * width + x0; x <= x1; x++, p++) {
          const dx = x - mx;
          const near = dx * dx * ws + dyw;
          if (near >= dist[p]) continue;
          const dL = L[p] - mL;
          const dA = A[p] - mA;
          const dB = B[p] - mB;
          const d = (dL * dL + dA * dA + dB * dB) * wc + near;
          if (d < dist[p]) {
            dist[p] = d;
            labels[p] = c;
          }
        }
      }
    }
    if (last) break;
    sum.fill(0);
    for (let y = round & 1; y < height; y += 2) {
      for (let x = 0, p = y * width; x < width; x++, p++) {
        const s = labels[p] * 6;
        sum[s] += x;
        sum[s + 1] += y;
        sum[s + 2] += L[p];
        sum[s + 3] += A[p];
        sum[s + 4] += B[p];
        sum[s + 5]++;
      }
    }
    for (let c = 0; c < k; c++) {
      const s = c * 6;
      const m = sum[s + 5];
      if (m === 0) continue;
      cx[c] = sum[s] / m;
      cy[c] = sum[s + 1] / m;
      cL[c] = sum[s + 2] / m;
      cA[c] = sum[s + 3] / m;
      cB[c] = sum[s + 4] / m;
    }
  }
  const count = relabelComponents(labels, width, height, Math.max(4, (fine ? fine.area : atomArea) * 0.2));
  return { labels, count };
}

/** Mean colour (three planes) and pixel count per label. */
export function averageColors({ L, A, B }, labels, count) {
  const sum = new Float64Array(count * 3);
  const area = new Float64Array(count);
  for (let p = 0; p < labels.length; p++) {
    const id = labels[p];
    const s = id * 3;
    sum[s] += L[p];
    sum[s + 1] += A[p];
    sum[s + 2] += B[p];
    area[id]++;
  }
  const mean = new Float32Array(count * 3);
  for (let id = 0; id < count; id++) {
    for (let j = 0; j < 3; j++) mean[id * 3 + j] = sum[id * 3 + j] / area[id];
  }
  return { mean, area };
}

/** Average 2x2 blocks. An odd last row or column is left out. */
export function halvePlane(src, width, height) {
  const w = width >> 1;
  const h = height >> 1;
  const out = new Float32Array(w * h);
  for (let y = 0, q = 0; y < h; y++) {
    for (let x = 0, p = 2 * y * width; x < w; x++, p += 2, q++) {
      out[q] = 0.25 * (src[p] + src[p + 1] + src[p + width] + src[p + width + 1]);
    }
  }
  return out;
}
