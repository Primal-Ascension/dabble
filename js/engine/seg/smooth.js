/**
 * Smoothing piece borders: every border pixel goes to the piece that best explains its colour
 * and its surroundings. Repeating this rounds off ragged edges while real edges hold still.
 */

const REACH = 3;

/** Offsets within a disc and how much each neighbour's vote counts. */
function votingDisc(width) {
  const at = [];
  const weight = [];
  let total = 0;
  for (let dy = -REACH; dy <= REACH; dy++) {
    for (let dx = -REACH; dx <= REACH; dx++) {
      const d2 = dx * dx + dy * dy;
      if (d2 === 0 || d2 > REACH * REACH + 1) continue;
      const w = Math.exp(-d2 / 5);
      at.push(dy * width + dx);
      weight.push(w);
      total += w;
    }
  }
  return { at: Int32Array.from(at), weight: Float64Array.from(weight, (w) => w / total) };
}

/**
 * True when removing pixel p cannot cut its piece in two, judged in the 3x3 block around it:
 * its same-piece side neighbours must be linked through that block. Expects p off the image rim.
 */
function removable(labels, p, width, id) {
  const n = labels[p - width] === id;
  const e = labels[p + 1] === id;
  const s = labels[p + width] === id;
  const w = labels[p - 1] === id;
  const sides = n + e + s + w;
  if (sides === 0) return false; // the piece would vanish
  if (sides === 1) return true;
  const links = (n && e && labels[p - width + 1] === id) + (e && s && labels[p + width + 1] === id)
    + (s && w && labels[p + width - 1] === id) + (w && n && labels[p - width - 1] === id);
  return links >= sides - 1;
}

/**
 * @param {Int32Array} labels changed in place
 * @param {{L, A, B}} planes
 * @param {Float32Array} paint L,a,b each piece is judged by, 3 per piece
 * @param {Object} opts
 * @param {number} opts.passes
 * @param {number} opts.pull how strongly colour holds a border in place against smoothing
 * @param {Uint8Array} [opts.locked] pixels that must not change
 * @param {boolean} opts.keepWhole never cut a piece in two (or remove its last pixel)
 * @param {(share: number) => void} [opts.onStep] called before every pass with the share done
 */
export function smoothBorders(labels, { L, A, B }, width, height, paint, opts) {
  const { passes, pull, locked, keepWhole, onStep = () => {} } = opts;
  const { at, weight } = votingDisc(width);
  const reach = at.length;
  const cand = new Int32Array(5);
  const score = new Float64Array(5);
  // A pixel's verdict can only change when something within reach of it did.
  const settled = new Uint8Array(labels.length);
  for (let pass = 0; pass < passes; pass++) {
    onStep(pass / passes);
    // Alternating direction, so pixels updated in place cannot drift one way.
    const back = pass & 1;
    for (let r = 0; r < height; r++) {
      const y = back ? height - 1 - r : r;
      const line = y * width;
      const deepRow = y >= REACH && y < height - REACH;
      for (let c = 0; c < width; c++) {
        const x = back ? width - 1 - c : c;
        const p = line + x;
        if (settled[p]) continue;
        const id = labels[p];
        const l = x > 0 ? labels[p - 1] : id;
        const rgt = x < width - 1 ? labels[p + 1] : id;
        const u = y > 0 ? labels[p - width] : id;
        const d = y < height - 1 ? labels[p + width] : id;
        if (l === id && rgt === id && u === id && d === id) continue;
        settled[p] = 1;
        if (locked && locked[p]) continue;
        const rim = x === 0 || y === 0 || x === width - 1 || y === height - 1;
        if (keepWhole && (rim ? !removableAtRim(labels, x, y, width, height, id) : !removable(labels, p, width, id))) continue;

        let m = 1;
        cand[0] = id;
        if (l !== id) cand[m++] = l;
        if (rgt !== id && rgt !== l) cand[m++] = rgt;
        if (u !== id && u !== l && u !== rgt) cand[m++] = u;
        if (d !== id && d !== l && d !== rgt && d !== u) cand[m++] = d;
        score.fill(0);
        if (deepRow && x >= REACH && x < width - REACH) {
          for (let i = 0; i < reach; i++) {
            const o = labels[p + at[i]];
            if (o === id) score[0] += weight[i];
            else if (o === cand[1]) score[1] += weight[i];
            else for (let j = 2; j < m; j++) if (o === cand[j]) { score[j] += weight[i]; break; }
          }
        } else {
          for (let i = 0; i < reach; i++) {
            const dy = Math.round(at[i] / width);
            const dx = at[i] - dy * width;
            if (x + dx < 0 || x + dx >= width || y + dy < 0 || y + dy >= height) continue;
            const o = labels[p + at[i]];
            for (let j = 0; j < m; j++) if (o === cand[j]) { score[j] += weight[i]; break; }
          }
        }
        let to = 0;
        let best = -Infinity;
        for (let j = 0; j < m; j++) {
          const q = cand[j] * 3;
          const dL = L[p] - paint[q];
          const dA = A[p] - paint[q + 1];
          const dB = B[p] - paint[q + 2];
          // Straight distance, not squared: one odd pixel cannot outvote its surroundings.
          const s = score[j] - pull * Math.sqrt(dL * dL + dA * dA + dB * dB) + (j === 0 ? 0.004 : 0);
          if (s > best) { best = s; to = j; }
        }
        if (to === 0) continue;
        labels[p] = cand[to];
        const y1 = Math.min(height - 1, y + REACH);
        const x0 = Math.max(0, x - REACH);
        const x1 = Math.min(width - 1, x + REACH);
        for (let v = Math.max(0, y - REACH); v <= y1; v++) settled.fill(0, v * width + x0, v * width + x1 + 1);
      }
    }
  }
}

/** `removable` for pixels on the image rim, where the 3x3 block is cut off. */
function removableAtRim(labels, x, y, width, height, id) {
  const same = (dx, dy) => {
    const qx = x + dx;
    const qy = y + dy;
    return qx >= 0 && qy >= 0 && qx < width && qy < height && labels[qy * width + qx] === id;
  };
  const n = same(0, -1);
  const e = same(1, 0);
  const s = same(0, 1);
  const w = same(-1, 0);
  const sides = n + e + s + w;
  if (sides === 0) return false;
  if (sides === 1) return true;
  const links = (n && e && same(1, -1)) + (e && s && same(1, 1)) + (s && w && same(-1, 1)) + (w && n && same(-1, -1));
  return links >= sides - 1;
}

/** Mark a disc in the deepest spot of every piece, so smoothing can never thin a piece below it. */
export function lockHearts(centre, radius, width, height, discRadius) {
  const locked = new Uint8Array(width * height);
  for (let i = 0; i < centre.length; i++) {
    const cx = centre[i] % width;
    const cy = (centre[i] - cx) / width;
    const r = Math.min(radius[i], discRadius);
    const reach = Math.ceil(r + 1);
    // Depth is measured to pixel centres less half a pixel, hence the half added here.
    const lim = (r + 0.5) * (r + 0.5);
    for (let dy = -reach; dy <= reach; dy++) {
      const y = cy + dy;
      if (y < 0 || y >= height) continue;
      for (let dx = -reach; dx <= reach; dx++) {
        const x = cx + dx;
        if (x < 0 || x >= width) continue;
        if (dx * dx + dy * dy < lim - 1e-6) locked[y * width + x] = 1;
      }
    }
  }
  return locked;
}
