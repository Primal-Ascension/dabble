/**
 * A stand-in segmenter for tests and demos. It ignores edges in the photo: pieces are the cells
 * of a jittered grid, so the result is valid and roughly looks like the photo, nothing more.
 */
import { deltaE, oklabToSrgb8, orderPalette, srgb8ToOklab } from './color.js';

/** Palette colours closer than this in OKLab would look the same. */
const MIN_COLOR_GAP = 0.03;
const REFINE_ROUNDS = 3;

/** Small seeded generator (mulberry32); integer maths, so the same everywhere. */
function randomSource(seed) {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Split an image into exactly `level.targetRegions` blobby cells. Same input, same output.
 * @param {import('./puzzle.js').RGBAImage} image
 * @param {import('./puzzle.js').LevelConfig} level
 * @returns {import('./puzzle.js').Segmentation}
 */
export function stubSegment(image, level) {
  const { width, height } = image;
  const regionCount = level.targetRegions;
  if (regionCount > width * height) {
    throw new RangeError(`${width} x ${height} pixels cannot hold ${regionCount} pieces`);
  }
  const grid = placeSeeds(width, height, regionCount);
  const labels = nearestSeed(width, height, grid);
  repairConnectivity(labels, width, height, grid);
  const { palette, regionColor } = colorCells(image, labels, regionCount, level.colors);
  return { width, height, labels, regionCount, palette, regionColor };
}

/**
 * One seed pixel per grid cell. Rows hold different numbers of cells so that the total is exact.
 * Cells are whole-pixel boxes that do not overlap, so no two seeds share a pixel.
 */
function placeSeeds(width, height, count) {
  const ideal = Math.round(Math.sqrt((count * height) / width));
  const rows = Math.min(height, Math.max(1, ideal, Math.ceil(count / width)));
  const rowStart = new Int32Array(rows + 1);
  for (let r = 0; r <= rows; r++) rowStart[r] = Math.floor((r * count) / rows);

  const seedX = new Int32Array(count);
  const seedY = new Int32Array(count);
  const random = randomSource(count);
  // Jitter covers the middle 80% of a cell: neighbours never crowd into slivers.
  const pick = (from, to) => from + Math.floor((0.1 + 0.8 * random()) * (to - from));
  for (let r = 0; r < rows; r++) {
    const cells = rowStart[r + 1] - rowStart[r];
    const y0 = Math.floor((r * height) / rows);
    const y1 = Math.floor(((r + 1) * height) / rows);
    for (let c = 0; c < cells; c++) {
      const id = rowStart[r] + c;
      seedX[id] = pick(Math.floor((c * width) / cells), Math.floor(((c + 1) * width) / cells));
      seedY[id] = pick(y0, y1);
    }
  }
  return { rows, rowStart, seedX, seedY };
}

/**
 * Label each pixel with the closest seed among the 3 x 3 grid cells around it. A closer seed can
 * very rarely sit outside those nine; the repair step tidies up what that leaves behind.
 */
function nearestSeed(width, height, { rows, rowStart, seedX, seedY }) {
  const labels = new Uint16Array(width * height);
  const best = new Int32Array(width);
  for (let y = 0; y < height; y++) {
    const line = y * width;
    const row = Math.min(rows - 1, Math.floor((y * rows) / height));
    best.fill(0x7fffffff);
    for (let r = Math.max(0, row - 1); r <= Math.min(rows - 1, row + 1); r++) {
      const first = rowStart[r];
      const cells = rowStart[r + 1] - first;
      // Walk seeds, not pixels: each covers its own column of the grid and one on either side.
      for (let c = 0; c < cells; c++) {
        const id = first + c;
        const sx = seedX[id];
        const dy = y - seedY[id];
        const dy2 = dy * dy;
        const from = Math.max(0, Math.floor(((c - 1) * width) / cells));
        const to = Math.min(width, Math.floor(((c + 2) * width) / cells));
        for (let x = from; x < to; x++) {
          const d = (x - sx) * (x - sx) + dy2;
          if (d < best[x]) {
            best[x] = d;
            labels[line + x] = id;
          }
        }
      }
    }
  }
  return labels;
}

/**
 * Keep only the part of each cell that is connected to its seed, then let the kept parts grow
 * over the leftovers. Seeds always belong to their own cell (distance 0), so every cell survives.
 */
function repairConnectivity(labels, width, height, { seedX, seedY }) {
  const n = labels.length;
  const kept = new Uint8Array(n);
  const queue = new Int32Array(n);
  let head = 0;
  let tail = 0;

  const visit = (q, id, adopt) => {
    if (kept[q]) return;
    if (labels[q] !== id) {
      if (!adopt) return;
      labels[q] = id;
    }
    kept[q] = 1;
    queue[tail++] = q;
  };
  /** Work through the queue; `adopt` decides whether pixels with other labels are taken over. */
  const spread = (adopt) => {
    while (head < tail) {
      const p = queue[head++];
      const id = labels[p];
      const x = p % width;
      if (x > 0) visit(p - 1, id, adopt);
      if (x < width - 1) visit(p + 1, id, adopt);
      if (p >= width) visit(p - width, id, adopt);
      if (p < n - width) visit(p + width, id, adopt);
    }
  };

  // One cell at a time: far kinder to the cache than growing all of them together.
  for (let id = 0; id < seedX.length; id++) {
    const p = seedY[id] * width + seedX[id];
    kept[p] = 1;
    queue[tail++] = p;
    spread(false);
  }
  if (tail < n) {
    head = 0; // the queue now lists every kept pixel: grow from all of them
    spread(true);
  }
}

/** Average colour per cell, a small palette for those averages, and the closest entry per cell. */
function colorCells(image, labels, regionCount, maxColors) {
  const { data } = image;
  const sum = new Float64Array(regionCount * 4);
  for (let p = 0, i = 0; p < labels.length; p++, i += 4) {
    const s = labels[p] * 4;
    sum[s] += data[i];
    sum[s + 1] += data[i + 1];
    sum[s + 2] += data[i + 2];
    sum[s + 3]++;
  }
  const cells = new Float64Array(regionCount * 3);
  for (let id = 0; id < regionCount; id++) {
    const s = id * 4;
    const mean = (c) => Math.round(sum[s + c] / sum[s + 3]);
    srgb8ToOklab(mean(0), mean(1), mean(2), cells, id * 3);
  }

  let centers = spreadOutColors(cells, maxColors);
  for (let round = 0; round < REFINE_ROUNDS; round++) {
    centers = averageByNearest(cells, centers);
  }

  // Match against the rounded bytes, since those are what people see.
  const bytes = new Uint8Array(centers.length);
  const rounded = new Float64Array(centers.length);
  for (let c = 0; c < centers.length; c += 3) {
    oklabToSrgb8(centers[c], centers[c + 1], centers[c + 2], bytes, c);
    srgb8ToOklab(bytes[c], bytes[c + 1], bytes[c + 2], rounded, c);
  }
  const chosen = new Uint8Array(regionCount);
  const slot = new Int32Array(bytes.length / 3).fill(-1);
  const used = [];
  for (let id = 0; id < regionCount; id++) {
    const c = nearest(cells, id * 3, rounded);
    if (slot[c] < 0) {
      slot[c] = used.length / 3;
      used.push(bytes[c * 3], bytes[c * 3 + 1], bytes[c * 3 + 2]);
    }
    chosen[id] = slot[c];
  }

  const { palette, remap } = orderPalette(Uint8Array.from(used));
  return { palette, regionColor: chosen.map((c) => remap[c]) };
}

/** Start with the first cell's colour, then keep adding the colour farthest from all chosen ones. */
function spreadOutColors(cells, maxColors) {
  const n = cells.length / 3;
  const gap = new Float64Array(n).fill(Infinity);
  const centers = [];
  let next = 0;
  while (centers.length < maxColors * 3) {
    const L = cells[next * 3];
    const a = cells[next * 3 + 1];
    const b = cells[next * 3 + 2];
    centers.push(L, a, b);
    next = 0;
    for (let i = 0; i < n; i++) {
      const d = deltaE(L, a, b, cells[i * 3], cells[i * 3 + 1], cells[i * 3 + 2]);
      if (d < gap[i]) gap[i] = d;
      if (gap[i] > gap[next]) next = i;
    }
    if (gap[next] < MIN_COLOR_GAP) break;
  }
  return Float64Array.from(centers);
}

/** One k-means step. A centre that attracts no cell stays where it is. */
function averageByNearest(cells, centers) {
  const total = new Float64Array(centers.length);
  const count = new Int32Array(centers.length / 3);
  for (let i = 0; i < cells.length; i += 3) {
    const c = nearest(cells, i, centers);
    count[c]++;
    total[c * 3] += cells[i];
    total[c * 3 + 1] += cells[i + 1];
    total[c * 3 + 2] += cells[i + 2];
  }
  return centers.map((v, i) => {
    const c = Math.floor(i / 3);
    return count[c] > 0 ? total[i] / count[c] : v;
  });
}

/** Index of the centre closest to the colour at `offset`; the lowest index wins a tie. */
function nearest(cells, offset, centers) {
  let best = 0;
  let bestD = Infinity;
  for (let c = 0; c < centers.length; c += 3) {
    const dL = cells[offset] - centers[c];
    const da = cells[offset + 1] - centers[c + 1];
    const db = cells[offset + 2] - centers[c + 2];
    const d = dL * dL + da * da + db * db;
    if (d < bestD) {
      bestD = d;
      best = c / 3;
    }
  }
  return best;
}
