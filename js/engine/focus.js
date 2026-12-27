/**
 * "Keep this sharp": turns the painter's spot into a weight for every pixel (SPEC 6.3). Pure.
 */
import { FOCUS_FEATHER, FOCUS_WEIGHT } from '../config.js';

/**
 * @typedef {Object} Focus A circle in fractions of the framed picture, so that it means the same
 *   place at every level. It may reach past the edge of the picture.
 * @property {number} x 0..1 of the width: the middle of the spot
 * @property {number} y 0..1 of the height
 * @property {number} r radius as a fraction of the picture's shorter side, more than 0
 */

/**
 * How many times denser than usual the pieces should be at each pixel: FOCUS_WEIGHT inside the
 * spot, 1 from FOCUS_FEATHER times its radius on, and a smoothstep between the two.
 * @param {number} width of the working image, px
 * @param {number} height
 * @param {Focus} focus
 * @returns {Float32Array} width*height values from 1 to FOCUS_WEIGHT, row-major
 * @throws {RangeError} when the spot has no usable middle or radius
 */
export function focusWeights(width, height, focus) {
  const { x, y, r } = focus;
  if (!(Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(r) && r > 0)) {
    throw new RangeError(`The focus spot is not a circle: x ${x}, y ${y}, r ${r}`);
  }
  const weights = new Float32Array(width * height).fill(1);
  const cx = x * width;
  const cy = y * height;
  const inner = r * Math.min(width, height);
  const outer = inner * FOCUS_FEATHER;

  // Only the box round the spot can differ from 1.
  const x0 = Math.max(0, Math.floor(cx - outer));
  const x1 = Math.min(width, Math.ceil(cx + outer));
  const y0 = Math.max(0, Math.floor(cy - outer));
  const y1 = Math.min(height, Math.ceil(cy + outer));
  for (let py = y0; py < y1; py++) {
    const dy = py + 0.5 - cy;
    for (let px = x0; px < x1; px++) {
      const dx = px + 0.5 - cx;
      const d = Math.sqrt(dx * dx + dy * dy);
      if (d >= outer) continue;
      let weight = FOCUS_WEIGHT;
      if (d > inner) {
        const t = (d - inner) / (outer - inner);
        weight += (1 - FOCUS_WEIGHT) * t * t * (3 - 2 * t);
      }
      weights[py * width + px] = weight;
    }
  }
  return weights;
}
