/**
 * Where each piece's number goes: the middle of the largest circle that fits in the piece.
 *
 * Everything here is in half pixels: pixel centres have odd coordinates, lattice lines even ones.
 */

/** Places within this share of the best radius count as equally good. */
const GOOD_ENOUGH = 0.9;

/**
 * Squared distance from every point of the half-pixel grid to the nearest pixel square of
 * another piece or the image edge. Exact, and linear in the number of pixels.
 *
 * Point (px, py), 1 <= px < 2w and 1 <= py < 2h, is entry (py - 1) * (2w - 1) + px - 1. Points on
 * a border have 0; any other point lies in the piece of pixel ((px - 1) >> 1, (py - 1) >> 1).
 *
 * The nearest point of a square lies straight across or on a corner, so its x is the point's own
 * or a lattice column. That turns each run of one piece on a row into a lower envelope of
 * parabolas over lattice columns (Felzenszwalb and Huttenlocher).
 * @param {import('../../core/puzzle.js').Segmentation} seg
 * @returns {Int32Array}
 */
export function borderDistances({ width: w, height: h, labels }) {
  // From each pixel centre straight down to another piece. The way up is tracked row by row.
  const down = new Uint16Array(w * h);
  for (let y = h - 1, p = w * h - 1; y >= 0; y--) {
    for (let x = 0; x < w; x++, p--) {
      down[p] = y < h - 1 && labels[p] === labels[p + w] ? down[p + w] + 2 : 1;
    }
  }

  const span = 2 * w - 1;
  const out = new Int32Array(span * (2 * h - 1));
  const up = new Uint16Array(w);
  const column = new Uint16Array(w); // straight up or down to another piece, whichever is nearer
  const site = new Int32Array(w + 1); // lattice columns on the envelope
  const height = new Float64Array(w + 1);
  const from = new Float64Array(w + 1); // where each one takes over

  /** One row of points; pixels x0 .. x1-1 beside or around it are all of one piece. */
  const fillRun = (x0, x1, base) => {
    let k = -1;
    for (let u = x0; u <= x1; u++) {
      const g = u === x0 || u === x1 ? 0 : Math.min(column[u - 1], column[u]);
      const f = g * g;
      const s = 2 * u;
      let cut = -Infinity;
      while (k >= 0) {
        cut = (f + s * s - height[k] - site[k] * site[k]) / (2 * (s - site[k]));
        if (cut > from[k]) break;
        k--;
      }
      k++;
      site[k] = s;
      height[k] = f;
      from[k] = k === 0 ? -Infinity : cut;
    }
    const last = k;
    k = 0;
    for (let c = 2 * x0 + 1; c < 2 * x1; c++) {
      while (k < last && from[k + 1] < c) k++;
      let d = (c - site[k]) * (c - site[k]) + height[k];
      if (c & 1) {
        const g = column[c >> 1];
        if (g * g < d) d = g * g;
      }
      out[base + c - 1] = d;
    }
  };

  for (let y = 0; y < h; y++) {
    const row = y * w;
    if (y > 0) {
      // The lattice line above this row: only where the pixels on both sides are one piece.
      const base = (2 * y - 1) * span;
      for (let x0 = 0; x0 < w;) {
        const id = labels[row + x0];
        let x1 = x0;
        while (x1 < w && labels[row + x1] === id && labels[row + x1 - w] === id) {
          column[x1] = Math.min(up[x1], down[row + x1]) + 1;
          x1++;
        }
        if (x1 > x0) fillRun(x0, x1, base);
        else x1++;
        x0 = x1;
      }
    }
    for (let x = 0; x < w; x++) {
      up[x] = y > 0 && labels[row + x] === labels[row + x - w] ? up[x] + 2 : 1;
      column[x] = Math.min(up[x], down[row + x]);
    }
    for (let x0 = 0; x0 < w;) {
      const id = labels[row + x0];
      let x1 = x0 + 1;
      while (x1 < w && labels[row + x1] === id) x1++;
      fillRun(x0, x1, 2 * y * span);
      x0 = x1;
    }
  }
  return out;
}

/**
 * @param {import('../../core/puzzle.js').Segmentation} seg
 * @param {Uint32Array} area pixels per piece
 * @returns {{labelX: Float32Array, labelY: Float32Array, labelR: Float32Array}}
 */
export function placeLabels(seg, area) {
  const { width: w, height: h, labels, regionCount: n } = seg;
  const dist = borderDistances(seg);
  const midX = new Float64Array(n); // centroid
  const midY = new Float64Array(n);
  for (let y = 0, p = 0; y < h; y++) {
    for (let x = 0; x < w; x++, p++) {
      midX[labels[p]] += 2 * x + 1;
      midY[labels[p]] += 2 * y + 1;
    }
  }

  const best = new Int32Array(n);
  for (let py = 1, i = 0; py < 2 * h; py++) {
    const row = ((py - 1) >> 1) * w;
    for (let px = 1; px < 2 * w; px++, i++) {
      const d = dist[i];
      if (d === 0) continue;
      const id = labels[row + ((px - 1) >> 1)];
      if (d > best[id]) best[id] = d;
    }
  }

  const enough = new Float64Array(n);
  for (let id = 0; id < n; id++) {
    midX[id] /= area[id];
    midY[id] /= area[id];
    enough[id] = best[id] * GOOD_ENOUGH * GOOD_ENOUGH;
  }
  const off = new Float64Array(n).fill(Infinity);
  const labelX = new Float32Array(n);
  const labelY = new Float32Array(n);
  const labelR = new Float32Array(n);
  for (let py = 1, i = 0; py < 2 * h; py++) {
    const row = ((py - 1) >> 1) * w;
    for (let px = 1; px < 2 * w; px++, i++) {
      const d = dist[i];
      if (d === 0) continue;
      const id = labels[row + ((px - 1) >> 1)];
      if (d < enough[id]) continue;
      const dx = px - midX[id];
      const dy = py - midY[id];
      const away = dx * dx + dy * dy;
      if (away >= off[id]) continue;
      off[id] = away;
      labelX[id] = px / 2;
      labelY[id] = py / 2;
      labelR[id] = Math.sqrt(d) / 2;
    }
  }
  return { labelX, labelY, labelR };
}
