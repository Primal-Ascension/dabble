/**
 * Label-map helpers: seeded random numbers, distances to piece borders, connected components.
 */

/** Small seeded generator (mulberry32), so results never depend on Math.random. */
export function randomSource(seed) {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * For every piece, the deepest pixel and how deep it is. Depth is the exact Euclidean distance
 * from a pixel centre to the nearest pixel centre of another piece or outside the image, minus
 * half a pixel.
 *
 * Works per row: the vertical distances of a run of equal labels feed a lower envelope of
 * parabolas, and the run's two end walls cut off everything beyond it. So one pass serves all
 * pieces at once.
 * @param {Int32Array|Uint16Array} labels
 * @param {number} [enough=Infinity] stop looking for a deeper pixel once a piece is this deep
 * @returns {{radius: Float32Array, centre: Int32Array}} per piece
 */
export function pieceDepths(labels, width, height, count, enough = Infinity) {
  const enough2 = (enough + 0.5) * (enough + 0.5);
  const n = width * height;
  const best = new Float32Array(count).fill(-1);
  const centre = new Int32Array(count);
  // Saturating at 255 is safe: pieces that deep are never in question.
  const vert = new Uint8Array(n);
  for (let x = 0; x < width; x++) vert[x] = 1;
  for (let p = width; p < n; p++) {
    const up = vert[p - width];
    vert[p] = labels[p] === labels[p - width] ? (up < 255 ? up + 1 : 255) : 1;
  }
  for (let p = n - width; p < n; p++) vert[p] = 1;
  for (let p = n - width - 1; p >= 0; p--) {
    const d = labels[p] === labels[p + width] ? vert[p + width] + 1 : 1;
    if (d < vert[p]) vert[p] = d;
  }

  const site = new Int32Array(width + 2);
  const siteF = new Float64Array(width + 2);
  const from = new Float64Array(width + 3);
  for (let y = 0; y < height; y++) {
    const line = y * width;
    let a = 0;
    while (a < width) {
      const id = labels[line + a];
      let b = a + 1;
      let peak = vert[line + a];
      while (b < width && labels[line + b] === id) {
        if (vert[line + b] > peak) peak = vert[line + b];
        b++;
      }
      const half = (b - a + 1) >> 1;
      const bound = Math.min(peak, half);
      if (bound * bound > best[id] && best[id] < enough2) {
        // Parabola roots: the wall at a-1, every pixel of the run, the wall at b.
        let k = 0;
        site[0] = a - 1;
        siteF[0] = 0;
        from[0] = -1e9;
        for (let q = a; q <= b; q++) {
          const f = q === b ? 0 : vert[line + q] * vert[line + q];
          let s = (f + q * q - siteF[k] - site[k] * site[k]) / (2 * (q - site[k]));
          while (k > 0 && s <= from[k]) {
            k--;
            s = (f + q * q - siteF[k] - site[k] * site[k]) / (2 * (q - site[k]));
          }
          k++;
          site[k] = q;
          siteF[k] = f;
          from[k] = s;
        }
        from[k + 1] = 1e9;
        let j = 0;
        for (let q = a; q < b; q++) {
          while (from[j + 1] < q) j++;
          const d = (q - site[j]) * (q - site[j]) + siteF[j];
          if (d > best[id]) {
            best[id] = d;
            centre[id] = line + q;
          }
        }
      }
      a = b;
    }
  }
  for (let i = 0; i < count; i++) best[i] = best[i] < 0 ? 0 : Math.sqrt(best[i]) - 0.5;
  return { radius: best, centre };
}

/**
 * Split a label map into 4-connected components. Components under `minArea` pixels are given to
 * a neighbouring component (the one sharing the longest border), so nothing tiny survives.
 * @param {Int32Array} labels replaced by dense component ids
 * @returns {number} how many components there are
 */
export function relabelComponents(labels, width, height, minArea) {
  const n = labels.length;
  const comp = new Int32Array(n).fill(-1);
  const queue = new Int32Array(n);
  const starts = [];
  let tail = 0;
  for (let s = 0; s < n; s++) {
    if (comp[s] >= 0) continue;
    const c = starts.length;
    const id = labels[s];
    starts.push(tail);
    comp[s] = c;
    let head = tail;
    queue[tail++] = s;
    while (head < tail) {
      const p = queue[head++];
      const x = p % width;
      if (x > 0 && comp[p - 1] < 0 && labels[p - 1] === id) { comp[p - 1] = c; queue[tail++] = p - 1; }
      if (x < width - 1 && comp[p + 1] < 0 && labels[p + 1] === id) { comp[p + 1] = c; queue[tail++] = p + 1; }
      if (p >= width && comp[p - width] < 0 && labels[p - width] === id) { comp[p - width] = c; queue[tail++] = p - width; }
      if (p < n - width && comp[p + width] < 0 && labels[p + width] === id) { comp[p + width] = c; queue[tail++] = p + width; }
    }
  }
  const count = starts.length;
  starts.push(tail);

  // Union the small ones into neighbours, smallest areas first so specks do not chain.
  const parent = new Int32Array(count);
  const area = new Int32Array(count);
  const small = [];
  for (let c = 0; c < count; c++) {
    parent[c] = c;
    area[c] = starts[c + 1] - starts[c];
    if (area[c] < minArea) small.push(c);
  }
  const find = (c) => {
    while (parent[c] !== c) { parent[c] = parent[parent[c]]; c = parent[c]; }
    return c;
  };
  small.sort((p, q) => area[p] - area[q] || p - q);
  const votes = new Int32Array(count);
  const voted = [];
  for (const c of small) {
    const root = find(c);
    if (area[root] >= minArea) continue;
    voted.length = 0;
    const vote = (q) => {
      if (comp[q] === c) return;
      const r = find(comp[q]);
      if (r !== root && votes[r]++ === 0) voted.push(r);
    };
    for (let i = starts[c]; i < starts[c + 1]; i++) {
      const p = queue[i];
      const x = p % width;
      if (x > 0) vote(p - 1);
      if (x < width - 1) vote(p + 1);
      if (p >= width) vote(p - width);
      if (p < n - width) vote(p + width);
    }
    let to = -1;
    let most = 0;
    for (const r of voted) {
      if (votes[r] > most || (votes[r] === most && r < to)) { most = votes[r]; to = r; }
      votes[r] = 0;
    }
    if (to < 0) continue;
    parent[root] = to;
    area[to] += area[root];
  }
  const dense = new Int32Array(count).fill(-1);
  let next = 0;
  for (let p = 0; p < n; p++) {
    const r = find(comp[p]);
    if (dense[r] < 0) dense[r] = next++;
    labels[p] = dense[r];
  }
  return next;
}
