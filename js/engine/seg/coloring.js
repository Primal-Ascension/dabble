/**
 * Final paints: refit the palette to the finished pieces and give each piece its number.
 */
import { orderPalette } from '../../core/color.js';
import { nearestColor, refinePalette, standsOut } from './palette.js';
import { toBytes } from './space.js';

/**
 * Typical colour of every piece: the mean, with pixels far from the piece's current paint
 * counting little, so a stray highlight or dark edge does not tint it.
 */
export function typicalColors({ L, A, B }, labels, count, paint) {
  const sum = new Float64Array(count * 4);
  const area = new Float64Array(count);
  for (let p = 0; p < labels.length; p++) {
    const id = labels[p];
    const q = id * 3;
    const dL = L[p] - paint[q];
    const dA = A[p] - paint[q + 1];
    const dB = B[p] - paint[q + 2];
    const w = 1 / (1 + (dL * dL + dA * dA + dB * dB) * 150);
    const s = id * 4;
    sum[s] += L[p] * w;
    sum[s + 1] += A[p] * w;
    sum[s + 2] += B[p] * w;
    sum[s + 3] += w;
    area[id]++;
  }
  const color = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    for (let j = 0; j < 3; j++) color[i * 3 + j] = sum[i * 4 + j] / sum[i * 4 + 3];
  }
  return { color, area };
}

function distance(p, i, q, j) {
  return Math.hypot(p[i * 3] - q[j * 3], p[i * 3 + 1] - q[j * 3 + 1], p[i * 3 + 2] - q[j * 3 + 2]);
}

/** Which palette entries no piece uses. */
function idleEntries(color, count, pal) {
  const used = new Uint8Array(pal.length / 3);
  for (let i = 0; i < count; i++) used[nearestColor(color, i, pal)] = 1;
  return used;
}

/** Drop unused entries. */
function onlyUsed(pal, used) {
  const out = [];
  for (let c = 0; c < used.length; c++) if (used[c]) out.push(pal[c * 3], pal[c * 3 + 1], pal[c * 3 + 2]);
  return Float64Array.from(out);
}

/**
 * @param {Float32Array} color typical colour per piece
 * @param {Float64Array} area pixels per piece
 * @param {Float64Array} startPal palette the pieces were built with
 * @param {{colors: number, minGap: number, power: number}} opts
 * @param {{u: Int32Array, v: Int32Array, len: Float64Array}} pairs touching pieces
 * @param {number} variety colour error accepted to give two touching pieces different numbers
 * @returns {{palette: Uint8Array, regionColor: Uint8Array}} in display order, all used
 */
export function paintPieces(color, area, startPal, { colors, minGap, power }, pairs, variety) {
  const count = area.length;
  const weight = Float64Array.from(area, (a) => Math.pow(a, power));
  let pal = refinePalette(startPal, color, weight, 3, minGap);
  pal = onlyUsed(pal, idleEntries(color, count, pal));

  // Spare paints go to the pieces that are worst served.
  while (pal.length / 3 < colors) {
    let worst = -1;
    let most = 0;
    for (let i = 0; i < count; i++) {
      const c = nearestColor(color, i, pal);
      const d = distance(color, i, pal, c);
      if (d < minGap * 1.6) continue;
      const v = d * Math.sqrt(area[i]);
      if (v > most && standsOut(color, i, pal, minGap)) { most = v; worst = i; }
    }
    if (worst < 0) break;
    const more = new Float64Array(pal.length + 3);
    more.set(pal);
    more.set(color.subarray(worst * 3, worst * 3 + 3), pal.length);
    pal = more;
  }
  pal = refinePalette(pal, color, weight, 4, minGap);

  // Rounding to bytes can shift who is nearest, so settle on the set that is really used.
  let { bytes, rounded } = toBytes(pal);
  for (;;) {
    const used = idleEntries(color, count, rounded);
    if (used.every((v) => v === 1)) break;
    ({ bytes, rounded } = toBytes(onlyUsed(rounded, used)));
  }
  const { palette, remap } = orderPalette(bytes);
  const chosen = varyNeighbours(color, rounded, pairs, variety);
  const regionColor = chosen.map((c) => remap[c]);
  return { palette, regionColor };
}

/**
 * Nearest paint for every piece, except that a nearly equal second choice wins when it keeps
 * touching pieces from sharing a number. A smooth sky then shimmers instead of being one number.
 */
function varyNeighbours(color, pal, { u, v, len }, variety) {
  const count = color.length / 3;
  const k = pal.length / 3;
  const chosen = new Uint8Array(count);
  const users = new Int32Array(k);
  for (let i = 0; i < count; i++) {
    chosen[i] = nearestColor(color, i, pal);
    users[chosen[i]]++;
  }
  const from = new Int32Array(count + 1);
  const around = new Float64Array(count);
  for (let e = 0; e < u.length; e++) {
    from[u[e] + 1]++;
    from[v[e] + 1]++;
    around[u[e]] += len[e];
    around[v[e]] += len[e];
  }
  for (let i = 0; i < count; i++) from[i + 1] += from[i];
  const fill = from.slice(0, count);
  const other = new Int32Array(from[count]);
  const shared = new Float64Array(from[count]);
  for (let e = 0; e < u.length; e++) {
    other[fill[u[e]]] = v[e];
    shared[fill[u[e]]++] = len[e];
    other[fill[v[e]]] = u[e];
    shared[fill[v[e]]++] = len[e];
  }
  const same = new Float64Array(k);
  for (let round = 0; round < 2; round++) {
    for (let i = 0; i < count; i++) {
      if (users[chosen[i]] === 1) continue; // every paint must stay in use
      same.fill(0);
      for (let q = from[i]; q < from[i + 1]; q++) same[chosen[other[q]]] += shared[q];
      let to = chosen[i];
      let best = Infinity;
      for (let c = 0; c < k; c++) {
        const cost = distance(color, i, pal, c) + variety * same[c] / around[i];
        if (cost < best) { best = cost; to = c; }
      }
      users[chosen[i]]--;
      users[to]++;
      chosen[i] = to;
    }
  }
  return chosen;
}
