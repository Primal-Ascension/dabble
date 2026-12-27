/**
 * The rules of painting: which piece a touch means, what a tap does, what is left, and saving and
 * restoring progress. No DOM and no drawing: the view and the screens listen to the events.
 */
import { createEmitter } from '../core/events.js';

/** Fills further apart than this start a new streak. */
const STREAK_GAP_MS = 1500;
/** One addTime call never adds more: the app was asleep or in the background. */
const MAX_TIME_STEP_MS = 5000;
/** Is a piece in view? It is looked for at this many points at most, each way, in the part of its box that is. */
const VIEW_SAMPLES = 32;

/**
 * The parts of a Puzzle (SPEC section 5) the game reads. It never copies or changes them.
 * @typedef {Pick<import('../core/puzzle.js').Puzzle, 'width'|'height'|'labels'|'regionCount'|
 *   'colorCount'|'regionColor'|'regionArea'|'regionBBox'|'labelX'|'labelY'|'labelR'>} GamePuzzle
 */

/**
 * The game's part of saved progress, which is {v: 1, game: GameSnapshot, view: ViewState}
 * (SPEC 8.1): save game.snapshot() as `game`, restore with createGame(puzzle, progress?.game).
 * @typedef {Object} GameSnapshot
 * @property {1} v
 * @property {Uint8Array} filledBits one bit per piece, piece i is bit (i & 7) of byte (i >> 3)
 * @property {Uint32Array} order piece ids in the order they were painted
 * @property {number} selectedColor
 * @property {number} elapsedMs
 * @property {number} taps
 * @property {number} wrongTaps
 */

/**
 * @typedef {Object} PickResult
 * @property {number} regionId -1 when there is no piece
 * @property {boolean} eligible true when tryFill(regionId) would paint it
 * @property {number} distance world px from the touch to the piece; Infinity when regionId is -1
 */

/**
 * x, y, `radius` and `distance` are in world px everywhere. Events:
 * - 'select' {color, auto}: auto is true when the game chose the colour itself
 * - 'fill' {regionId, color, x, y, filledCount, remainingInColor, streak}
 * - 'wrong' {regionId, color}: color is the piece's own colour, not the selected one
 * - 'colorComplete' {color}
 * - 'complete' {elapsedMs, taps, wrongTaps}
 * - 'hint' {regionId}
 * - 'bulk' {count, filledCount}: only from fillAll
 *
 * Every event is sent after the state it describes is in place.
 * @typedef {Object} Game
 * @property {Uint8Array} filled read-only to callers; 1 means painted
 * @property {number} filledCount
 * @property {number} total
 * @property {number} selectedColor palette index, or -1 once the picture is complete
 * @property {number} elapsedMs
 * @property {number} taps fills and wrong taps
 * @property {number} wrongTaps
 * @property {number} streak length of the run of quick fills, 1 for the first
 * @property {number} orderCount
 * @property {number} totalRemaining
 * @property {number} progress 0 to 1
 * @property {string} restoreNote starts with 'new', 'restored', 'repaired' or 'reset'. 'reset' means
 *   the snapshot could not be read: save nothing until the painter agrees to start again
 * @property {(k: number) => boolean} select
 * @property {(regionId: number, at?: {x: number, y: number} | null, nowMs?: number) =>
 *   'filled' | 'already' | 'wrong' | 'invalid'} tryFill
 * @property {(x: number, y: number) => number} regionAt -1 outside the picture
 * @property {(x: number, y: number, radius: number, out: PickResult, clearRadius?: number) =>
 *   PickResult} pickTarget clearRadius is Infinity when left out
 * @property {(x0: number, y0: number, x1: number, y1: number, radius: number, out: Int32Array) =>
 *   number} strokeTargets
 * @property {(rect: {x0: number, y0: number, x1: number, y1: number}, out?: Uint32Array) =>
 *   Uint32Array} remainingInRect unpainted pieces of each colour with any part in the rectangle
 * @property {(k: number) => number} remaining unpainted pieces of colour k; 0 when out of range
 * @property {(k: number) => number} countOf all pieces of colour k; 0 when out of range
 * @property {(k: number) => boolean} isColorDone false when out of range
 * @property {(from: number) => number} nextUnfinishedColor -1 when every colour is finished
 * @property {(nearX: number, nearY: number) => number} hint piece id, or -1
 * @property {(ms: number) => void} addTime
 * @property {(i: number) => number} orderAt the i-th painted piece; -1 when out of range
 * @property {() => Uint32Array} getOrder a copy
 * @property {() => GameSnapshot} snapshot independent of the game
 * @property {(options?: {except?: Iterable<number>}) => number} fillAll
 * @property {(type: string, fn: Function) => (() => void)} on the returned function removes the
 *   handler
 */

/**
 * Start a painting, or carry on from a snapshot. A damaged snapshot never throws: see restoreNote.
 * @param {GamePuzzle} puzzle
 * @param {GameSnapshot | null} [snapshot]
 * @returns {Game}
 */
export function createGame(puzzle, snapshot) {
  const { width, height, labels, regionCount: total, colorCount, regionColor } = puzzle;
  const { labelX, labelY, labelR, regionBBox } = puzzle;
  const { on, emit } = createEmitter();

  const filled = new Uint8Array(total);
  const order = new Uint32Array(total);
  const counts = new Uint32Array(colorCount);
  for (let id = 0; id < total; id++) counts[regionColor[id]]++;
  const left = counts.slice();

  // Scratch space for strokeTargets, made once so that a swipe never allocates.
  const seen = new Uint8Array(total);
  const found = new Int32Array(total);
  const reachedAt = new Float64Array(total);
  const reachedGap = new Float64Array(total);
  const segment = new Float64Array(8); // see measureGap

  let filledCount = 0;
  let selectedColor = -1;
  let elapsedMs = 0;
  let taps = 0;
  let wrongTaps = 0;
  let streak = 0;
  let lastFillMs = -Infinity;

  const isRegion = (id) => Number.isInteger(id) && id >= 0 && id < total;
  const isColor = (k) => Number.isInteger(k) && k >= 0 && k < colorCount;

  /** The bookkeeping of one painted piece. No events. */
  function paint(id) {
    filled[id] = 1;
    order[filledCount++] = id;
    left[regionColor[id]]--;
  }

  /**
   * The first unfinished colour after `from`, wrapping round; `from` itself is looked at last.
   * @param {number} from palette index; anything else starts at colour 0
   * @returns {number} palette index, or -1 when every colour is finished
   */
  function nextUnfinishedColor(from) {
    const start = isColor(from) ? from : -1;
    for (let step = 1; step <= colorCount; step++) {
      const k = (start + step) % colorCount;
      if (left[k] > 0) return k;
    }
    return -1;
  }

  /** Leave a finished colour. Does nothing if an event handler has already chosen another one. */
  function advanceColor() {
    if (selectedColor >= 0 && left[selectedColor] > 0) return;
    const next = nextUnfinishedColor(selectedColor);
    if (next < 0) return;
    selectedColor = next;
    emit('select', { color: next, auto: true });
  }

  function finish() {
    selectedColor = -1; // first, so that a handler that saves the game stores the final state
    emit('complete', { elapsedMs, taps, wrongTaps });
  }

  /**
   * Choose a colour. A finished colour is allowed. Once the picture is complete there is nothing
   * to choose, so selectedColor stays -1 and this returns false.
   * @param {number} k palette index
   * @returns {boolean} false, with nothing changed, when k is out of range or nothing is left
   */
  function select(k) {
    if (!isColor(k) || filledCount === total) return false;
    selectedColor = k;
    emit('select', { color: k, auto: false });
    return true;
  }

  /**
   * Tap a piece.
   * @param {number} regionId
   * @param {{x: number, y: number} | null} [at] where the paint starts, in world coordinates;
   *   without it, the number's position
   * @param {number} [nowMs] time of the tap, on the performance.now() clock
   * @returns {'filled' | 'already' | 'wrong' | 'invalid'} 'already' and 'invalid' change and send nothing
   */
  function tryFill(regionId, at, nowMs) {
    if (!isRegion(regionId)) return 'invalid';
    if (filled[regionId]) return 'already';
    const color = regionColor[regionId];
    taps++;
    if (color !== selectedColor) {
      wrongTaps++;
      streak = 0;
      emit('wrong', { regionId, color });
      return 'wrong';
    }

    const now = Number.isFinite(nowMs) ? nowMs : performance.now();
    // Absolute: touch events can carry a time slightly before the previous fill's.
    streak = Math.abs(now - lastFillMs) <= STREAK_GAP_MS ? streak + 1 : 1;
    lastFillMs = now;
    paint(regionId);

    // Read before the events go out: a handler may paint more pieces.
    const remainingInColor = left[color];
    const wasLast = filledCount === total;
    const touched = Boolean(at) && Number.isFinite(at.x) && Number.isFinite(at.y);
    emit('fill', {
      regionId,
      color,
      x: touched ? at.x : labelX[regionId],
      y: touched ? at.y : labelY[regionId],
      filledCount,
      remainingInColor,
      streak,
    });
    if (remainingInColor === 0) {
      emit('colorComplete', { color });
      if (wasLast) finish();
      else advanceColor();
    }
    return 'filled';
  }

  /**
   * @param {number} x world x
   * @param {number} y world y
   * @returns {number} the piece at that point, or -1 outside the picture
   */
  function regionAt(x, y) {
    if (!(x >= 0 && y >= 0 && x < width && y < height)) return -1;
    return labels[Math.floor(y) * width + Math.floor(x)];
  }

  /**
   * The piece a touch means. Distances are to the nearest edge of a pixel's square. In order:
   * 1. the piece under the point, if it can be painted now;
   * 2. the piece under the point, not eligible, if it is unpainted, has another colour and is at
   *    least `clearRadius` in size: a clear hit on a wrong piece must not paint its neighbour;
   * 3. the nearest piece within `radius` that can be painted now; the smaller id wins a tie;
   * 4. the piece under the point, not eligible, or -1 outside the picture.
   * @param {number} x world x; may lie outside the picture
   * @param {number} y world y
   * @param {number} radius how far to look, in world px
   * @param {PickResult} out overwritten and returned, so that no object is made per touch
   * @param {number} [clearRadius] world px, compared with the piece's labelR
   * @returns {PickResult}
   */
  function pickTarget(x, y, radius, out, clearRadius = Infinity) {
    const under = regionAt(x, y);
    const color = selectedColor;
    out.regionId = under;
    out.eligible = false;
    out.distance = under < 0 ? Infinity : 0;
    if (color < 0 || left[color] === 0) return out;
    if (under >= 0 && !filled[under]) {
      out.eligible = regionColor[under] === color;
      if (out.eligible || labelR[under] >= clearRadius) return out;
    }
    if (!(radius > 0) || !Number.isFinite(x) || !Number.isFinite(y)) return out;

    const cx = Math.floor(x);
    const cy = Math.floor(y);
    const lastStep = Math.min(Math.ceil(radius) + 1, Math.max(cy, height - 1 - cy));
    const fromRight = Math.max(cx, 0);
    const fromLeft = Math.min(cx - 1, width - 1);
    let best = radius * radius;
    let bestId = -1;
    // Work outwards from the touch, so that a close hit cuts the search short.
    for (let step = 0; step <= lastStep; step++) {
      if (step > 1 && (step - 1) * (step - 1) > best) break;
      for (let side = step === 0 ? 1 : -1; side <= 1; side += 2) {
        const row = cy + side * step;
        if (row < 0 || row >= height) continue;
        const dy = row > y ? row - y : row + 1 < y ? y - row - 1 : 0;
        const dy2 = dy * dy;
        const line = row * width;
        for (let px = fromRight; px < width; px++) {
          const dx = px > x ? px - x : 0;
          const d = dx * dx + dy2;
          if (d > best) break;
          const id = labels[line + px];
          if (regionColor[id] !== color || filled[id]) continue;
          if (d < best || bestId < 0 || id < bestId) {
            best = d;
            bestId = id;
          }
        }
        for (let px = fromLeft; px >= 0; px--) {
          const dx = x - px - 1;
          const d = dx * dx + dy2;
          if (d > best) break;
          const id = labels[line + px];
          if (regionColor[id] !== color || filled[id]) continue;
          if (d < best || bestId < 0 || id < bestId) {
            best = d;
            bestId = id;
          }
        }
      }
    }
    if (bestId >= 0) {
      out.regionId = bestId;
      out.eligible = true;
      out.distance = Math.sqrt(best);
    }
    return out;
  }

  /** Stroke order: first reached, then nearest to the finger's path, then the smaller id. */
  function comesBefore(a, b) {
    if (reachedAt[a] !== reachedAt[b]) return reachedAt[a] < reachedAt[b];
    if (reachedGap[a] !== reachedGap[b]) return reachedGap[a] < reachedGap[b];
    return a < b;
  }

  /** Shell sort of found[0..n): in place, where a typed array's sort(fn) would allocate. */
  function sortFound(n) {
    let gap = 1;
    while (gap < n / 3) gap = gap * 3 + 1;
    for (; gap >= 1; gap = (gap - 1) / 3) {
      for (let i = gap; i < n; i++) {
        const id = found[i];
        let j = i;
        while (j >= gap && comesBefore(id, found[j - gap])) {
          found[j] = found[j - gap];
          j -= gap;
        }
        found[j] = id;
      }
    }
  }

  /**
   * Swipe painting: every unpainted piece of the selected colour with a pixel within `radius` of
   * the segment, each once. They come in the order the finger reaches them: by the smallest
   * position along the segment of any of the piece's pixels in reach (at the pixel's centre).
   * @param {number} x0 world coordinates of the segment
   * @param {number} y0
   * @param {number} x1
   * @param {number} y1
   * @param {number} radius world px
   * @param {Int32Array} out receives the ids. If it is too short it gets the first ones: paint
   *   those and call again for the rest
   * @returns {number} how many ids were written
   */
  function strokeTargets(x0, y0, x1, y1, radius, out) {
    const color = selectedColor;
    if (color < 0 || left[color] === 0) return 0;
    if (!Number.isFinite(x0 + y0 + x1 + y1)) return 0;
    const r = radius > 0 ? radius : 0;
    const reach = r * r;
    const dx = x1 - x0;
    const dy = y1 - y0;
    const length = Math.sqrt(dx * dx + dy * dy);
    const ux = length > 0 ? dx / length : 0;
    const uy = length > 0 ? dy / length : 0;

    segment[0] = x0;
    segment[1] = y0;
    segment[2] = x1;
    segment[3] = y1;
    segment[4] = ux;
    segment[5] = uy;
    segment[6] = length;

    // The scan box is one pixel generous on every side; the exact distance decides.
    const top = Math.max(0, Math.floor(Math.min(y0, y1) - r) - 1);
    const bottom = Math.min(height - 1, Math.floor(Math.max(y0, y1) + r) + 1);
    let n = 0;
    for (let row = top; row <= bottom; row++) {
      // The part of the segment that can reach this row, as fractions a..b of its length.
      let a = 0;
      let b = 1;
      if (dy !== 0) {
        const s0 = (row - r - y0) / dy;
        const s1 = (row + 1 + r - y0) / dy;
        a = Math.min(1, Math.max(0, Math.min(s0, s1)));
        b = Math.max(0, Math.min(1, Math.max(s0, s1)));
      }
      const xa = x0 + dx * a;
      const xb = x0 + dx * b;
      const from = Math.max(0, Math.floor(Math.min(xa, xb) - r) - 1);
      const to = Math.min(width - 1, Math.floor(Math.max(xa, xb) + r) + 1);
      const line = row * width;
      for (let px = from; px <= to; px++) {
        const id = labels[line + px];
        if (regionColor[id] !== color || filled[id]) continue;
        const along = (px + 0.5 - x0) * ux + (row + 0.5 - y0) * uy;
        const t = along < 0 ? 0 : along > length ? length : along;
        if (seen[id] && t > reachedAt[id]) continue;
        measureGap(px, row, segment);
        const gap = segment[7];
        if (gap > reach) continue;
        if (!seen[id]) {
          seen[id] = 1;
          found[n++] = id;
        } else if (t === reachedAt[id] && gap >= reachedGap[id]) {
          continue;
        }
        reachedAt[id] = t;
        reachedGap[id] = gap;
      }
    }

    sortFound(n);
    const written = Math.min(n, out.length);
    for (let i = 0; i < n; i++) {
      seen[found[i]] = 0;
      if (i < written) out[i] = found[i];
    }
    return written;
  }

  /**
   * Does any pixel of a piece lie in a rectangle? The part of the piece's box in it is looked at in full
   * when it is small, else on a grid, so a sliver of a large piece can be missed.
   */
  function showsIn(id, x0, y0, x1, y1) {
    const b = id * 4;
    const left0 = Math.max(regionBBox[b], Math.floor(x0));
    const top0 = Math.max(regionBBox[b + 1], Math.floor(y0));
    const w = Math.min(regionBBox[b + 2], Math.ceil(x1)) - left0;
    const h = Math.min(regionBBox[b + 3], Math.ceil(y1)) - top0;
    if (!(w > 0 && h > 0)) return false;
    const cols = Math.min(w, VIEW_SAMPLES);
    const rows = Math.min(h, VIEW_SAMPLES);
    for (let r = 0; r < rows; r++) {
      const line = (top0 + Math.floor(((r + 0.5) * h) / rows)) * width + left0;
      for (let c = 0; c < cols; c++) if (labels[line + Math.floor(((c + 0.5) * w) / cols)] === id) return true;
    }
    return false;
  }

  /**
   * The unpainted pieces of each colour of which any part lies in a rectangle: the number position
   * (x0 <= x < x1, y0 <= y < y1), or else a pixel of the piece. For the palette: a colour with a count
   * above 0 is in view, and the one to offer is the one with the highest count, the lower number
   * winning a tie.
   * @param {{x0: number, y0: number, x1: number, y1: number}} rect world coordinates
   * @param {Uint32Array} [out] one entry per colour, overwritten; pass one to reuse it
   * @returns {Uint32Array} `out`
   */
  function remainingInRect({ x0, y0, x1, y1 }, out = new Uint32Array(colorCount)) {
    out.fill(0);
    if (!(x0 < x1 && y0 < y1)) return out;
    for (let id = 0; id < total; id++) {
      if (filled[id]) continue;
      const x = labelX[id];
      const y = labelY[id];
      if ((x >= x0 && x < x1 && y >= y0 && y < y1) || showsIn(id, x0, y0, x1, y1)) out[regionColor[id]]++;
    }
    return out;
  }

  /**
   * Find a piece to paint next. Moves on to the next unfinished colour if this one is finished.
   * @param {number} nearX world point to stay close to, normally the middle of the screen
   * @param {number} nearY
   * @returns {number} piece id, or -1 when the picture is complete
   */
  function hint(nearX, nearY) {
    if (filledCount === total) return -1;
    advanceColor();
    let bestId = -1;
    let best = Infinity;
    for (let id = 0; id < total; id++) {
      if (regionColor[id] !== selectedColor || filled[id]) continue;
      const dx = labelX[id] - nearX;
      const dy = labelY[id] - nearY;
      const d = dx * dx + dy * dy;
      if (bestId < 0 || d < best) {
        best = d;
        bestId = id;
      }
    }
    emit('hint', { regionId: bestId });
    return bestId;
  }

  /**
   * Add active painting time. One call adds at most 5 seconds. Never call it after 'complete':
   * the saved time would then differ from the one that event reported.
   * @param {number} ms
   */
  function addTime(ms) {
    if (ms > 0) elapsedMs += Math.min(ms, MAX_TIME_STEP_MS);
  }

  /** @returns {GameSnapshot} independent of the game, safe to store or post to a worker */
  function takeSnapshot() {
    const filledBits = new Uint8Array(Math.ceil(total / 8));
    for (let id = 0; id < total; id++) if (filled[id]) filledBits[id >> 3] |= 1 << (id & 7);
    return { v: 1, filledBits, order: getOrder(), selectedColor, elapsedMs, taps, wrongTaps };
  }

  /** @returns {Uint32Array} a copy: piece ids in the order they were painted */
  function getOrder() {
    return order.slice(0, filledCount);
  }

  /**
   * For tests and the debug hook: paint every piece except the listed ones, in id order. These are
   * not taps, so taps and streak stay as they are. Sends one 'bulk' event, then 'complete' if
   * nothing is left, or 'select' if the selected colour was finished by this.
   * @param {{except?: Iterable<number>}} [options]
   * @returns {number} how many pieces were painted; with 0 no event is sent
   */
  function fillAll({ except = [] } = {}) {
    const keep = new Set(except);
    const before = filledCount;
    const wasOpen = selectedColor >= 0 && left[selectedColor] > 0;
    for (let id = 0; id < total; id++) if (!filled[id] && !keep.has(id)) paint(id);
    const count = filledCount - before;
    if (count === 0) return 0;
    const wasLast = filledCount === total;
    emit('bulk', { count, filledCount });
    if (wasLast) finish();
    else if (wasOpen) advanceColor();
    return count;
  }

  /** Take over a snapshot as far as it can be trusted. Returns the text for restoreNote. */
  function restore(snap) {
    if (snap === null || snap === undefined) return 'new';
    // A later format may mean something else by the same fields.
    if (snap.v !== 1) return 'reset: not a version 1 snapshot';
    const bits = snap.filledBits;
    const wanted = Math.ceil(total / 8);
    if (!isByteList(bits)) return 'reset: filledBits is missing or not a list of bytes';
    if (bits.length !== wanted) {
      return `reset: filledBits is ${bits.length} bytes, this puzzle needs ${wanted}`;
    }
    const isSet = (id) => ((bits[id >> 3] >> (id & 7)) & 1) === 1;
    const problems = [];

    const fault = orderFault(snap.order, isSet);
    if (fault === '') {
      for (let i = 0; i < snap.order.length; i++) paint(snap.order[i]);
    } else {
      for (let id = 0; id < total; id++) if (isSet(id)) paint(id);
      problems.push(`${fault}, order rebuilt in id order`);
    }

    const amount = (name, fallback) => {
      if (Number.isFinite(snap[name]) && snap[name] >= 0) return snap[name];
      problems.push(`${name} was not usable`);
      return fallback;
    };
    elapsedMs = amount('elapsedMs', 0);
    wrongTaps = amount('wrongTaps', 0);
    taps = amount('taps', filledCount + wrongTaps);

    if (filledCount < total) {
      if (isColor(snap.selectedColor)) selectedColor = snap.selectedColor;
      else problems.push('selectedColor was not usable');
    }
    return problems.length === 0 ? 'restored' : `repaired: ${problems.join('; ')}`;
  }

  /** What is wrong with a saved order, or '' when it lists exactly the painted pieces once each. */
  function orderFault(saved, isSet) {
    if (!isList(saved)) return 'order is missing';
    let painted = 0;
    for (let id = 0; id < total; id++) if (isSet(id)) painted++;
    if (saved.length !== painted) return `order has ${saved.length} ids for ${painted} painted pieces`;
    const listed = new Uint8Array(total);
    for (let i = 0; i < saved.length; i++) {
      const id = saved[i];
      if (!isRegion(id)) return `order entry ${i} is not a piece`;
      if (listed[id]) return `order repeats piece ${id}`;
      if (!isSet(id)) return `order lists piece ${id}, which is not painted`;
      listed[id] = 1;
    }
    return '';
  }

  const restoreNote = restore(snapshot);
  if (selectedColor < 0) selectedColor = nextUnfinishedColor(-1);

  return {
    filled,
    total,
    restoreNote,
    get filledCount() { return filledCount; },
    get selectedColor() { return selectedColor; },
    get elapsedMs() { return elapsedMs; },
    get taps() { return taps; },
    get wrongTaps() { return wrongTaps; },
    get streak() { return streak; },
    get orderCount() { return filledCount; },
    get totalRemaining() { return total - filledCount; },
    get progress() { return filledCount / total; },
    orderAt: (i) => (Number.isInteger(i) && i >= 0 && i < filledCount ? order[i] : -1),
    getOrder,
    select,
    tryFill,
    remaining: (k) => (isColor(k) ? left[k] : 0),
    countOf: (k) => (isColor(k) ? counts[k] : 0),
    isColorDone: (k) => isColor(k) && left[k] === 0,
    nextUnfinishedColor,
    regionAt,
    pickTarget,
    strokeTargets,
    remainingInRect,
    hint,
    addTime,
    snapshot: takeSnapshot,
    fillAll,
    on,
  };
}

/** Saved arrays normally come back typed; plain ones (from JSON) are just as usable. */
function isList(value) {
  return Array.isArray(value) || (ArrayBuffer.isView(value) && typeof value.length === 'number');
}

/** Like isList, for bytes. Anything else in it, a BigInt for one, would throw in bit arithmetic. */
function isByteList(value) {
  if (value instanceof Uint8Array) return true;
  if (!Array.isArray(value)) return false;
  for (let i = 0; i < value.length; i++) {
    if (!(Number.isInteger(value[i]) && value[i] >= 0 && value[i] <= 255)) return false;
  }
  return true;
}

/**
 * Squared distance between pixel (px, py), as a unit square, and a segment; 0 when they touch.
 * Pixel centres would not do: at a small radius a stroke could cross a piece and miss it.
 *
 * Numbers go in and out through one array, because the engine may allocate for every fractional
 * number passed to or returned from a function, and this runs for each pixel of a swipe.
 * @param {number} px
 * @param {number} py
 * @param {Float64Array} s x0, y0, x1, y1, unit direction x, y, length; the result goes in s[7]
 */
function measureGap(px, py, s) {
  const x0 = s[0];
  const y0 = s[1];
  const x1 = s[2];
  const y1 = s[3];
  const ux = s[4];
  const uy = s[5];
  const length = s[6];
  if (Math.max(x0, x1) >= px && Math.min(x0, x1) <= px + 1
    && Math.max(y0, y1) >= py && Math.min(y0, y1) <= py + 1) {
    // The boxes overlap, so they touch unless all four corners lie on one side of the line.
    const c0 = ux * (py - y0) - uy * (px - x0);
    const c1 = c0 - uy;
    const c2 = c0 + ux;
    const c3 = c1 + ux;
    if (Math.min(c0, c1, c2, c3) <= 0 && Math.max(c0, c1, c2, c3) >= 0) {
      s[7] = 0;
      return;
    }
  }
  // Apart: the shortest link starts at an end of the segment or at a corner of the pixel.
  let best = Infinity;
  for (let end = 0; end < 4; end += 2) {
    const dx = Math.max(px - s[end], 0, s[end] - px - 1);
    const dy = Math.max(py - s[end + 1], 0, s[end + 1] - py - 1);
    best = Math.min(best, dx * dx + dy * dy);
  }
  for (let corner = 0; corner < 4; corner++) {
    const x = px + (corner & 1) - x0;
    const y = py + (corner >> 1) - y0;
    const t = Math.min(length, Math.max(0, x * ux + y * uy));
    const dx = x - ux * t;
    const dy = y - uy * t;
    best = Math.min(best, dx * dx + dy * dy);
  }
  s[7] = best;
}
