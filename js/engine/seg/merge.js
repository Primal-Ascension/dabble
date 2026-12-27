/**
 * Joining patches into pieces on a neighbour graph.
 *
 * Each node knows what it would cost to paint it with every palette colour (sum over its patches
 * of area times colour error). The best paint of a joined piece, and the exact extra error of a
 * join, then follow by adding two rows. The majority colour wins, never a muddy average.
 */

/** Binary heap of edge ids keyed by cost; equal costs come out in edge order. */
class EdgeHeap {
  constructor(capacity) {
    this.key = new Float64Array(capacity);
    this.edge = new Int32Array(capacity);
    this.size = 0;
  }

  push(key, edge) {
    if (this.size === this.key.length) {
      const k = new Float64Array(this.size * 2);
      const e = new Int32Array(this.size * 2);
      k.set(this.key);
      e.set(this.edge);
      this.key = k;
      this.edge = e;
    }
    const { key: K, edge: E } = this;
    let i = this.size++;
    while (i > 0) {
      const up = (i - 1) >> 1;
      if (K[up] < key || (K[up] === key && E[up] <= edge)) break;
      K[i] = K[up];
      E[i] = E[up];
      i = up;
    }
    K[i] = key;
    E[i] = edge;
  }

  /** Remove the cheapest entry; its cost is left in `topKey`. */
  pop() {
    const { key: K, edge: E } = this;
    const out = E[0];
    this.topKey = K[0];
    const n = --this.size;
    const key = K[n];
    const edge = E[n];
    let i = 0;
    for (;;) {
      let c = 2 * i + 1;
      if (c >= n) break;
      if (c + 1 < n && (K[c + 1] < K[c] || (K[c + 1] === K[c] && E[c + 1] < E[c]))) c++;
      if (key < K[c] || (key === K[c] && edge <= E[c])) break;
      K[i] = K[c];
      E[i] = E[c];
      i = c;
    }
    K[i] = key;
    E[i] = edge;
    return out;
  }
}

/** Pairs of touching labels and the length of the border they share. */
export function touchingPairs(labels, width, height, count) {
  let cap = 1 << 16;
  while (cap < count * 12) cap <<= 1;
  const mask = cap - 1;
  const slotU = new Int32Array(cap).fill(-1);
  const slotV = new Int32Array(cap);
  const slotE = new Int32Array(cap);
  const u = [];
  const v = [];
  const len = [];
  const slotOf = (p, q) => {
    const a = p < q ? p : q;
    const b = p < q ? q : p;
    let h = (Math.imul(a, 0x9e3779b1) ^ Math.imul(b, 0x85ebca6b)) >>> 0;
    h = (h ^ (h >>> 15)) & mask;
    while (slotU[h] >= 0 && (slotU[h] !== a || slotV[h] !== b)) h = (h + 1) & mask;
    if (slotU[h] < 0) {
      slotU[h] = a;
      slotV[h] = b;
      slotE[h] = u.length;
      u.push(a);
      v.push(b);
      len.push(0);
    }
    return slotE[h];
  };
  // Borders repeat the same pair pixel after pixel: along the row for vertical neighbours, down
  // the column for horizontal ones. Remembering the last pair skips most lookups.
  const recent = new Int32Array(width).fill(-1);
  const recentA = new Int32Array(width);
  const recentB = new Int32Array(width);
  for (let y = 0, p = 0; y < height; y++) {
    let a = -1;
    let b = -1;
    let edge = -1;
    for (let x = 0; x < width; x++, p++) {
      const id = labels[p];
      if (x + 1 < width) {
        const o = labels[p + 1];
        if (o !== id) {
          if (recent[x] < 0 || recentA[x] !== id || recentB[x] !== o) {
            recent[x] = slotOf(id, o);
            recentA[x] = id;
            recentB[x] = o;
          }
          len[recent[x]]++;
        }
      }
      if (y + 1 < height) {
        const o = labels[p + width];
        if (o !== id) {
          if (a !== id || b !== o) {
            edge = slotOf(id, o);
            a = id;
            b = o;
          }
          len[edge]++;
        }
      }
    }
  }
  return { u: Int32Array.from(u), v: Int32Array.from(v), len: Float64Array.from(len) };
}

/** Per node and palette colour: pixels times colour error of painting it that way. */
export function paintCosts(mean, area, pal) {
  const n = area.length;
  const k = pal.length / 3;
  const cost = new Float32Array(n * k);
  for (let i = 0, q = 0; i < n; i++) {
    for (let c = 0; c < k; c++, q++) {
      const dL = mean[i * 3] - pal[c * 3];
      const dA = mean[i * 3 + 1] - pal[c * 3 + 1];
      const dB = mean[i * 3 + 2] - pal[c * 3 + 2];
      cost[q] = area[i] * Math.sqrt(dL * dL + dA * dA + dB * dB);
    }
  }
  return cost;
}

/**
 * The neighbour graph with its join queue.
 * @param {{labels, width, height, count, mean, area, radius, pal, tune, pairs, weights}} input
 *   mean, area and radius are per label and are changed in place as nodes join, and so are pairs
 *   (touchingPairs of the labels, to save finding them) and weights (labelWeights), if given.
 *   With weights, tune.gain says how many times dearer a join is at a weight
 */
export class PieceGraph {
  constructor({ labels, width, height, count, mean, area, radius, pal, tune, pairs = touchingPairs(labels, width, height, count), weights = null }) {
    const m = pairs.u.length;
    Object.assign(this, { width, height, count, mean, area, radius, tune, pal, alive: count });
    this.colors = pal.length / 3;
    this.weight = weights && weights.mean;
    this.core = weights && weights.core;
    this.gain = weights && Float64Array.from(weights.mean, tune.gain);
    this.paint = paintCosts(mean, area, pal);
    this.end = [pairs.u, pairs.v];
    this.len = pairs.len;
    this.dead = new Uint8Array(m);
    this.parent = Int32Array.from({ length: count }, (_, i) => i);
    this.perimeter = new Float64Array(count);
    this.degree = new Int32Array(count);
    this.head = new Int32Array(count).fill(-1);
    this.next = [new Int32Array(m), new Int32Array(m)];
    this.mark = new Int32Array(count).fill(-1);
    this.best = new Float64Array(count);
    this.color = new Uint8Array(count);
    for (let i = 0; i < count; i++) this.repaint(i);
    for (let e = 0; e < m; e++) {
      for (let s = 0; s < 2; s++) {
        const i = this.end[s][e];
        this.next[s][e] = this.head[i];
        this.head[i] = e * 2 + s;
        this.perimeter[i] += this.len[e];
        this.degree[i]++;
      }
    }
    this.liveKey = new Float64Array(m);
    this.heap = new EdgeHeap(m * 2 + 16);
    for (let e = 0; e < m; e++) this.enqueue(e);
  }

  /** Recompute a node's best paint. */
  repaint(i) {
    const { paint, colors } = this;
    const q = i * colors;
    let best = Infinity;
    let at = 0;
    for (let c = 0; c < colors; c++) if (paint[q + c] < best) { best = paint[q + c]; at = c; }
    this.best[i] = best;
    this.color[i] = at;
  }

  /** What joining the two ends of an edge would cost. Lower joins first. */
  joinCost(e, ignoreThin) {
    const { paint, colors, mean, area, tune, radius } = this;
    const i = this.end[0][e];
    const j = this.end[1][e];
    let best = Infinity;
    for (let c = 0, p = i * colors, q = j * colors; c < colors; c++, p++, q++) {
      const v = paint[p] + paint[q];
      if (v < best) best = v;
    }
    const extra = Math.max(0, best - this.best[i] - this.best[j]);
    const dL = mean[i * 3] - mean[j * 3];
    const dA = mean[i * 3 + 1] - mean[j * 3 + 1];
    const dB = mean[i * 3 + 2] - mean[j * 3 + 2];
    const d2 = dL * dL + dA * dA + dB * dB;
    const ai = area[i];
    const aj = area[j];
    const lesser = ai < aj ? ai : aj;
    const pair = (ai * aj) / (ai + aj);
    const tone = pair * (d2 + tune.flat * tune.flat) / 0.05;
    // Short shared borders make straggly shapes: 1 when one wraps the other, up to 2 or so.
    const touch = this.len[e] / Math.min(this.perimeter[i], this.perimeter[j]);
    const shape = Math.pow(touch < 0.05 ? 0.05 : touch, -tune.shape);
    let v = (extra + tune.tone * tone) * shape / Math.pow(lesser, tune.smallBoost);
    if (!ignoreThin && (radius[i] < tune.minRadius || radius[j] < tune.minRadius)) v *= tune.thin;
    // The lesser of the two is the one that would be lost, so its place decides.
    if (this.gain) v *= this.gain[ai < aj ? i : j];
    return v;
  }

  enqueue(e) {
    const key = this.joinCost(e, false);
    this.liveKey[e] = key;
    this.heap.push(key, e);
  }

  find(i) {
    const { parent } = this;
    while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; }
    return i;
  }

  /** Visit live edges of a node as fn(edge, other), dropping dead ones from its list. */
  eachEdge(i, fn) {
    const { next, end, dead } = this;
    let prev = -1;
    let ref = this.head[i];
    while (ref >= 0) {
      const e = ref >> 1;
      const s = ref & 1;
      const after = next[s][e];
      if (dead[e]) {
        if (prev < 0) this.head[i] = after;
        else next[prev & 1][prev >> 1] = after;
      } else {
        fn(e, end[1 - s][e]);
        prev = ref;
      }
      ref = after;
    }
  }

  /** Join the two ends of an edge. Returns the surviving node. */
  join(edge) {
    const { end, len, mark, paint, colors, mean, area, next } = this;
    let a = end[0][edge];
    let b = end[1][edge];
    if (this.degree[a] < this.degree[b]) { const t = a; a = b; b = t; }
    const shared = len[edge];
    this.dead[edge] = 1;
    const total = area[a] + area[b];
    for (let j = 0; j < 3; j++) {
      mean[a * 3 + j] = (mean[a * 3 + j] * area[a] + mean[b * 3 + j] * area[b]) / total;
    }
    if (this.gain) {
      this.weight[a] = (this.weight[a] * area[a] + this.weight[b] * area[b]) / total;
      this.core[a] += this.core[b];
      this.gain[a] = this.tune.gain(this.weight[a]);
    }
    area[a] = total;
    for (let c = 0; c < colors; c++) paint[a * colors + c] += paint[b * colors + c];
    this.repaint(a);
    if (this.radius[b] > this.radius[a]) this.radius[a] = this.radius[b];
    this.perimeter[a] += this.perimeter[b] - 2 * shared;
    this.parent[b] = a;
    this.alive--;

    const moved = [];
    let viaOthers = 0;
    this.eachEdge(b, (e, o) => { moved.push(e, o); viaOthers += this.degree[o]; });
    // Find edges the two have in common. A background piece can touch thousands of others, so
    // when its own list is the longer way round, look in the lists of the shared neighbours.
    const stamp = this.degree[a] <= viaOthers;
    if (stamp) this.eachEdge(a, (e, o) => { mark[o] = e; });
    else {
      for (let i = 1; i < moved.length; i += 2) {
        const o = moved[i];
        this.eachEdge(o, (e, back) => { if (back === a) mark[o] = e; });
      }
    }
    for (let i = 0; i < moved.length; i += 2) {
      const e = moved[i];
      const o = moved[i + 1];
      const twin = mark[o];
      if (twin >= 0) {
        len[twin] += len[e];
        this.dead[e] = 1;
        this.degree[o]--;
        moved[i] = twin;
      } else {
        const s = end[0][e] === b ? 0 : 1;
        end[s][e] = a;
        next[s][e] = this.head[a];
        this.head[a] = e * 2 + s;
        this.degree[a]++;
      }
    }
    this.degree[a]--;
    if (stamp) this.eachEdge(a, (e, o) => { mark[o] = -1; });
    else for (let i = 1; i < moved.length; i += 2) mark[moved[i]] = -1;
    for (let i = 0; i < moved.length; i += 2) this.enqueue(moved[i]);
    return a;
  }

  /** Join the cheapest pairs until `target` pieces are left (or nothing can be joined). */
  joinDownTo(target, onStep) {
    const { heap, dead, liveKey } = this;
    let steps = 0;
    while (this.alive > target && heap.size > 0) {
      const e = heap.pop();
      const key = heap.topKey;
      if (dead[e] || key !== liveKey[e]) continue;
      const now = this.joinCost(e, false);
      if (now > key * 1.000001) {
        liveKey[e] = now;
        heap.push(now, e);
        continue;
      }
      this.join(e);
      if (onStep && (++steps & 2047) === 0) onStep(this.alive);
    }
  }

  /** Give every piece thinner than minRadius to its best neighbour. Returns how many were. */
  dissolveThin() {
    const { radius, area, tune } = this;
    const thin = [];
    for (let i = 0; i < this.count; i++) {
      if (this.parent[i] === i && radius[i] < tune.minRadius) thin.push(i);
    }
    thin.sort((p, q) => radius[p] - radius[q] || area[p] - area[q] || p - q);
    for (const i of thin) {
      if (this.parent[i] !== i || radius[i] >= tune.minRadius) continue;
      let to = -1;
      let best = Infinity;
      this.eachEdge(i, (e) => {
        const v = this.joinCost(e, true);
        if (v < best) { best = v; to = e; }
      });
      if (to >= 0) this.join(to);
    }
    return thin.length;
  }

  /** Dense ids for the surviving nodes: map[node] = piece. */
  pieces() {
    const map = new Int32Array(this.count);
    const roots = [];
    for (let i = 0; i < this.count; i++) if (this.parent[i] === i) { map[i] = roots.length; roots.push(i); }
    for (let i = 0; i < this.count; i++) map[i] = map[this.find(i)];
    return { map, roots };
  }
}
