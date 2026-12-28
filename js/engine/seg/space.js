/**
 * The colour space all decisions are made in: OKLab with two changes.
 *
 * Plain OKLab spends many lightness steps on near-blacks, and pieces would go to invisible steps in
 * near-black areas. Ottosson's "toe" removes nearly all of them, and a large dark area goes flat. So
 * lightness is the average of the two. Colour (a, b) shrinks a little along with it, then counts
 * about twice as much as lightness, because a wrong hue is noticed sooner than a wrong shade.
 */
import { imageToOklab, oklabToSrgb8, srgb8ToOklab } from '../../core/color.js';

const CHROMA_WEIGHT = 2.1;
const K1 = 0.206;
const K2 = 0.03;
const K3 = (1 + K1) / (1 + K2);

/** Lightness here from OKLab lightness. */
function toe(x) {
  const t = K3 * x - K1;
  return 0.25 * (t + Math.sqrt(t * t + 4 * K2 * K3 * x)) + 0.5 * x;
}

/** And back, by halving the interval: only ever used on a few palette entries. */
function untoe(l) {
  let lo = 0;
  let hi = 1.05;
  for (let i = 0; i < 40; i++) {
    const mid = 0.5 * (lo + hi);
    if (toe(mid) < l) lo = mid;
    else hi = mid;
  }
  return 0.5 * (lo + hi);
}

/** How much a and b are stretched at an OKLab lightness. */
function tintAt(x) {
  const y = Math.max(x, 1e-3);
  return CHROMA_WEIGHT * Math.sqrt(toe(y) / y);
}

const STEPS = 4096;
const TOE = new Float32Array(STEPS + 2);
const TINT = new Float32Array(STEPS + 2);
for (let i = 0; i < STEPS + 2; i++) {
  TOE[i] = toe(i / STEPS);
  TINT[i] = tintAt(i / STEPS);
}

/** @returns {{L: Float32Array, A: Float32Array, B: Float32Array}} one plane per axis */
export function colorPlanes(image) {
  const lab = imageToOklab(image);
  const n = image.width * image.height;
  const L = new Float32Array(n);
  const A = new Float32Array(n);
  const B = new Float32Array(n);
  for (let p = 0, q = 0; p < n; p++, q += 3) {
    const i = Math.min(STEPS, Math.max(0, (lab[q] * STEPS + 0.5) | 0));
    L[p] = TOE[i];
    A[p] = lab[q + 1] * TINT[i];
    B[p] = lab[q + 2] * TINT[i];
  }
  return { L, A, B };
}

/** Plain OKLab from this space, into out[0..2]. */
function toOklab(pal, c, out) {
  const x = untoe(pal[c]);
  const tint = tintAt(x);
  out[0] = x;
  out[1] = pal[c + 1] / tint;
  out[2] = pal[c + 2] / tint;
}

/** Plain OKLab copy of a colour list: what decides whether two paints look different. */
export function plainOklab(pal) {
  const out = new Float64Array(pal.length);
  const one = [0, 0, 0];
  for (let c = 0; c < pal.length; c += 3) {
    toOklab(pal, c, one);
    out.set(one, c);
  }
  return out;
}

/** Round colours to real sRGB bytes and back, since bytes are what people see. */
export function toBytes(pal) {
  const bytes = new Uint8Array(pal.length);
  const rounded = new Float64Array(pal.length);
  const one = [0, 0, 0];
  for (let c = 0; c < pal.length; c += 3) {
    toOklab(pal, c, one);
    oklabToSrgb8(one[0], one[1], one[2], bytes, c);
    srgb8ToOklab(bytes[c], bytes[c + 1], bytes[c + 2], one, 0);
    const tint = tintAt(one[0]);
    rounded[c] = toe(one[0]);
    rounded[c + 1] = one[1] * tint;
    rounded[c + 2] = one[2] * tint;
  }
  return { bytes, rounded };
}
