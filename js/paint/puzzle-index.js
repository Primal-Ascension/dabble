/**
 * Finds the pieces and outlines in a part of the picture (SPEC 7.2, "The puzzle index").
 * Pure. Made once when a painting is loaded, never saved.
 */
import { INDEX_TILE_WORLD } from '../config.js';
import { OUTSIDE } from '../core/puzzle.js';

/** @typedef {import('../core/puzzle.js').Puzzle} Puzzle */

/**
 * Lists are packed: the entries of item i are list[start[i]] to list[start[i + 1] - 1], rising.
 * @typedef {Object} PuzzleIndex
 * @property {Float32Array} arcBox A*4: x0, y0, x1, y1 of the control points, world px
 * @property {Uint32Array} colorStart K+1
 * @property {Uint16Array} colorPieces N, pieces by colour
 * @property {Uint32Array} pieceArcStart N+1
 * @property {Uint32Array} pieceArcs arc numbers of each piece, each once
 * @property {number} tileCols tiles are INDEX_TILE_WORLD px wide and high, row by row
 * @property {number} tileRows
 * @property {Uint32Array} tilePieceStart
 * @property {Uint16Array} tilePieces pieces with an arc box that touches the tile, or that cover it
 * @property {Uint32Array} tileArcStart
 * @property {Uint32Array} tileArcs arcs whose box touches the tile
 */

/** Turn counts per item, kept at [i + 1], into start offsets. */
function sumUp(start) {
  for (let i = 1; i < start.length; i++) start[i] += start[i - 1];
  return start;
}

function boxArcs({ arcA, arcOffsets, arcPoints }) {
  const box = new Float32Array(arcA.length * 4);
  for (let a = 0; a < arcA.length; a++) {
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (let i = arcOffsets[a] * 2; i < arcOffsets[a + 1] * 2; i += 2) {
      const x = arcPoints[i];
      const y = arcPoints[i + 1];
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
    box[a * 4] = x0;
    box[a * 4 + 1] = y0;
    box[a * 4 + 2] = x1;
    box[a * 4 + 3] = y1;
  }
  return box;
}

/**
 * @param {Puzzle} puzzle
 * @returns {PuzzleIndex}
 */
export function createPuzzleIndex(puzzle) {
  const { width, height, labels, regionCount, colorCount, regionColor, arcA, arcB } = puzzle;
  const arcs = arcA.length;
  const arcBox = boxArcs(puzzle);

  const colorStart = new Uint32Array(colorCount + 1);
  for (let id = 0; id < regionCount; id++) colorStart[regionColor[id] + 1]++;
  sumUp(colorStart);
  const colorPieces = new Uint16Array(regionCount);
  const colorAt = colorStart.slice();
  for (let id = 0; id < regionCount; id++) colorPieces[colorAt[regionColor[id]]++] = id;

  // An arc lies between two different pieces, so going through the arcs lists it once for each.
  const pieceArcStart = new Uint32Array(regionCount + 1);
  for (let a = 0; a < arcs; a++) {
    pieceArcStart[arcA[a] + 1]++;
    if (arcB[a] !== OUTSIDE) pieceArcStart[arcB[a] + 1]++;
  }
  sumUp(pieceArcStart);
  const pieceArcs = new Uint32Array(pieceArcStart[regionCount]);
  const arcAt = pieceArcStart.slice();
  for (let a = 0; a < arcs; a++) {
    pieceArcs[arcAt[arcA[a]]++] = a;
    if (arcB[a] !== OUTSIDE) pieceArcs[arcAt[arcB[a]]++] = a;
  }

  const size = INDEX_TILE_WORLD;
  const tileCols = Math.ceil(width / size);
  const tileRows = Math.ceil(height / size);
  const tiles = tileCols * tileRows;
  /** Calls visit(tile, arc) for every tile an arc's box touches, a shared edge included. */
  const eachTile = (visit) => {
    for (let a = 0; a < arcs; a++) {
      const c0 = Math.max(0, Math.ceil(arcBox[a * 4] / size) - 1);
      const r0 = Math.max(0, Math.ceil(arcBox[a * 4 + 1] / size) - 1);
      const c1 = Math.min(tileCols - 1, Math.floor(arcBox[a * 4 + 2] / size));
      const r1 = Math.min(tileRows - 1, Math.floor(arcBox[a * 4 + 3] / size));
      for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) visit(r * tileCols + c, a);
    }
  };
  const tileArcStart = new Uint32Array(tiles + 1);
  eachTile((t) => { tileArcStart[t + 1]++; });
  sumUp(tileArcStart);
  const tileArcs = new Uint32Array(tileArcStart[tiles]);
  const tileAt = tileArcStart.slice();
  eachTile((t, a) => { tileArcs[tileAt[t]++] = a; });

  const tilePieceStart = new Uint32Array(tiles + 1);
  const lastTile = new Int32Array(regionCount).fill(-1);
  const list = [];
  const found = [];
  for (let t = 0; t < tiles; t++) {
    found.length = 0;
    const add = (id) => {
      if (id === OUTSIDE || lastTile[id] === t) return;
      lastTile[id] = t;
      found.push(id);
    };
    for (let i = tileArcStart[t]; i < tileArcStart[t + 1]; i++) {
      add(arcA[tileArcs[i]]);
      add(arcB[tileArcs[i]]);
    }
    // A piece in the tile with no arc near it covers the tile, so the middle pixel names it.
    const col = t % tileCols;
    const row = (t - col) / tileCols;
    const x = Math.floor((col * size + Math.min(width, (col + 1) * size)) / 2);
    const y = Math.floor((row * size + Math.min(height, (row + 1) * size)) / 2);
    add(labels[y * width + x]);
    found.sort((a, b) => a - b);
    for (const id of found) list.push(id);
    tilePieceStart[t + 1] = list.length;
  }

  return {
    arcBox, colorStart, colorPieces, pieceArcStart, pieceArcs, tileCols, tileRows,
    tilePieceStart, tilePieces: Uint16Array.from(list), tileArcStart, tileArcs,
  };
}

/**
 * The box round a piece's arcs. A curve may stray from the pixels, so this is not regionBBox.
 * @param {PuzzleIndex} index
 * @param {number} id
 * @param {ArrayLike<number>} [out] receives x0, y0, x1, y1
 * @returns {ArrayLike<number>} out
 */
export function pieceBox(index, id, out = [0, 0, 0, 0]) {
  const { arcBox, pieceArcStart, pieceArcs } = index;
  out[0] = out[1] = Infinity;
  out[2] = out[3] = -Infinity;
  for (let i = pieceArcStart[id]; i < pieceArcStart[id + 1]; i++) {
    const b = pieceArcs[i] * 4;
    if (arcBox[b] < out[0]) out[0] = arcBox[b];
    if (arcBox[b + 1] < out[1]) out[1] = arcBox[b + 1];
    if (arcBox[b + 2] > out[2]) out[2] = arcBox[b + 2];
    if (arcBox[b + 3] > out[3]) out[3] = arcBox[b + 3];
  }
  return out;
}

/**
 * The pieces that may show in a rectangle: every one that does, and few that do not.
 * @param {Puzzle} puzzle
 * @param {PuzzleIndex} index
 * @returns {(x0: number, y0: number, x1: number, y1: number) => number[]} ids, rising. The list is
 *   used again by the next call
 */
export function createPieceFinder(puzzle, index) {
  const size = INDEX_TILE_WORLD;
  const { tileCols, tileRows, tilePieceStart, tilePieces } = index;
  const n = puzzle.regionCount;
  const boxes = new Float32Array(n * 4);
  const box = [0, 0, 0, 0];
  for (let id = 0; id < n; id++) boxes.set(pieceBox(index, id, box), id * 4);
  const seen = new Uint32Array(n);
  let round = 0;
  const out = [];

  return (x0, y0, x1, y1) => {
    round++;
    out.length = 0;
    const c0 = Math.max(0, Math.floor(x0 / size));
    const r0 = Math.max(0, Math.floor(y0 / size));
    const c1 = Math.min(tileCols - 1, Math.floor(x1 / size));
    const r1 = Math.min(tileRows - 1, Math.floor(y1 / size));
    for (let r = r0; r <= r1; r++) {
      for (let c = c0; c <= c1; c++) {
        const t = r * tileCols + c;
        for (let i = tilePieceStart[t]; i < tilePieceStart[t + 1]; i++) {
          const id = tilePieces[i];
          if (seen[id] === round) continue;
          seen[id] = round;
          const b = id * 4;
          if (boxes[b] <= x1 && boxes[b + 2] >= x0 && boxes[b + 1] <= y1 && boxes[b + 3] >= y0) out.push(id);
        }
      }
    }
    // Tiles list rising ids, so one tile needs no sort.
    if (r1 > r0 || c1 > c0) out.sort((a, b) => a - b);
    return out;
  };
}
