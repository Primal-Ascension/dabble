/**
 * Colour maths in OKLab. Hot-path functions write into a caller's array and allocate nothing.
 * L runs 0..1; a and b are roughly -0.4..0.4. Distances of about 0.02 are just visible.
 */

/** Palette colours with less OKLab chroma than this count as neutral. */
export const NEUTRAL_CHROMA = 0.04;

/** sRGB byte to linear light. */
const TO_LINEAR = new Float64Array(256);
for (let i = 0; i < 256; i++) {
  const c = i / 255;
  TO_LINEAR[i] = c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

/**
 * Linear light to sRGB byte. The curve is steepest near black, at 12.92 * 255 levels per unit,
 * so 16384 steps are 0.2 of a level apart there: fine enough to land on the right byte.
 */
const GAMMA_STEPS = 16383;
const TO_SRGB8 = new Uint8Array(GAMMA_STEPS + 1);
for (let i = 0; i <= GAMMA_STEPS; i++) {
  const v = i / GAMMA_STEPS;
  const c = v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055;
  TO_SRGB8[i] = Math.round(c * 255);
}

/** The first comparison is written so that NaN becomes 0. */
function encode(v) {
  return !(v > 0) ? 0 : v >= 1 ? 255 : TO_SRGB8[(v * GAMMA_STEPS + 0.5) | 0];
}

/**
 * Convert one sRGB colour to OKLab.
 * @param {number} r integer 0..255
 * @param {number} g integer 0..255
 * @param {number} b integer 0..255
 * @param {Float32Array|Float64Array|number[]} out receives L, a, b
 * @param {number} [offset=0] index of L in `out`
 */
export function srgb8ToOklab(r, g, b, out, offset = 0) {
  const lr = TO_LINEAR[r];
  const lg = TO_LINEAR[g];
  const lb = TO_LINEAR[b];
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
  out[offset] = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  out[offset + 1] = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  out[offset + 2] = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
}

/**
 * Convert one OKLab colour to sRGB bytes. Colours outside sRGB are clamped per channel.
 * @param {number} L
 * @param {number} a
 * @param {number} b
 * @param {Uint8Array|Uint8ClampedArray|number[]} out receives r, g, b
 * @param {number} [offset=0] index of r in `out`
 */
export function oklabToSrgb8(L, a, b, out, offset = 0) {
  const l0 = L + 0.3963377774 * a + 0.2158037573 * b;
  const m0 = L - 0.1055613458 * a - 0.0638541728 * b;
  const s0 = L - 0.0894841775 * a - 1.291485548 * b;
  const l = l0 * l0 * l0;
  const m = m0 * m0 * m0;
  const s = s0 * s0 * s0;
  out[offset] = encode(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s);
  out[offset + 1] = encode(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s);
  out[offset + 2] = encode(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s);
}

/**
 * Convert a whole image. Alpha is ignored.
 * @param {import('./puzzle.js').RGBAImage} image
 * @returns {Float32Array} L, a, b per pixel, row-major
 */
export function imageToOklab(image) {
  const { data } = image;
  const n = image.width * image.height;
  const lab = new Float32Array(n * 3);
  let last = -1;
  for (let i = 0, p = 0, q = 0; i < n; i++, p += 4, q += 3) {
    const r = data[p];
    const g = data[p + 1];
    const b = data[p + 2];
    const key = (r << 16) | (g << 8) | b;
    // Neighbouring pixels are often identical, and copying is much cheaper than three cube roots.
    if (key === last) {
      lab[q] = lab[q - 3];
      lab[q + 1] = lab[q - 2];
      lab[q + 2] = lab[q - 1];
    } else {
      srgb8ToOklab(r, g, b, lab, q);
      last = key;
    }
  }
  return lab;
}

/**
 * Colour difference: Euclidean distance in OKLab.
 * @returns {number}
 */
export function deltaE(L1, a1, b1, L2, a2, b2) {
  const dL = L1 - L2;
  const da = a1 - a2;
  const db = b1 - b2;
  return Math.sqrt(dL * dL + da * da + db * db);
}

/**
 * OKLab chroma (colourfulness): 0 for greys, about 0.32 for the most vivid sRGB colours.
 * @returns {number}
 */
export function chroma(a, b) {
  return Math.sqrt(a * a + b * b);
}

/**
 * OKLab hue angle in radians, from 0 up to 2 pi. Reds are near 0.5, greens 2.5, blues 4.6.
 * Meaningless for neutrals.
 * @returns {number}
 */
export function hue(a, b) {
  const h = Math.atan2(b, a);
  return h < 0 ? h + 2 * Math.PI : h;
}

/**
 * Put a palette in display order: neutrals (chroma under 0.04) from light to dark, then
 * chromatic colours by rising hue angle, equal hues from light to dark. Any remaining tie keeps
 * the old order, so the result is deterministic.
 * @param {Uint8Array} palette K*3 sRGB bytes, K up to 256
 * @returns {{palette: Uint8Array, remap: Uint8Array}} a new palette, and remap[oldIndex] = newIndex
 */
export function orderPalette(palette) {
  const k = palette.length / 3;
  if (!Number.isInteger(k) || k > 256) {
    throw new RangeError(`Palette length ${palette.length} is not 3 bytes for up to 256 colours`);
  }
  const lab = [0, 0, 0];
  const entries = [];
  for (let i = 0; i < k; i++) {
    srgb8ToOklab(palette[i * 3], palette[i * 3 + 1], palette[i * 3 + 2], lab, 0);
    const neutral = chroma(lab[1], lab[2]) < NEUTRAL_CHROMA;
    entries.push({ i, L: lab[0], h: neutral ? -1 : hue(lab[1], lab[2]) });
  }
  entries.sort((p, q) => p.h - q.h || q.L - p.L || p.i - q.i);

  const ordered = new Uint8Array(k * 3);
  const remap = new Uint8Array(k);
  entries.forEach(({ i }, to) => {
    remap[i] = to;
    ordered.set(palette.subarray(i * 3, i * 3 + 3), to * 3);
  });
  return { palette: ordered, remap };
}
