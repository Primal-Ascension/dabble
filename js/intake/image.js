/**
 * Photo intake: get a picture from the camera or the library, turn and crop it,
 * and make the working image for the engine. Everything happens on this device;
 * nothing here touches the network.
 */
import { levelById, workSize } from '../config.js';

/** @typedef {{width: number, height: number, data: Uint8ClampedArray}} RGBAImage */
/** @typedef {import('../config.js').LevelConfig} LevelConfig */
/**
 * @typedef {Object} Frame
 * @property {0 | 1 | 2 | 3} turns quarter turns clockwise, applied first (after the photo's own orientation)
 * @property {number} x the crop, as fractions 0..1 of the turned picture
 * @property {number} y
 * @property {number} width
 * @property {number} height
 */
/**
 * The "Keep this sharp" spot (SPEC 6.3), in fractions of the framed picture.
 * @typedef {{x: number, y: number, r: number}} Focus
 */
/**
 * @typedef {Object} FramedPhoto
 * @property {Blob} photo JPEG at workSize('insane'), whatever the level will be
 * @property {number} width of that JPEG
 * @property {number} height of that JPEG
 * @property {number} sourceWidth of the crop, in pixels of the original
 * @property {number} sourceHeight of the crop, in pixels of the original
 * @property {Focus | null} focus passed through untouched
 */
/**
 * @typedef {Object} WorkImage
 * @property {RGBAImage} image at the level's working size, opaque
 * @property {Blob} photo the framed JPEG at Insane size: the one that is stored
 * @property {number} width of image
 * @property {number} height of image
 * @property {number} sourceWidth of the crop, in pixels of the original
 * @property {number} sourceHeight of the crop, in pixels of the original
 * @property {Focus | null} focus
 */
/** @typedef {'decode' | 'too-small' | 'memory' | 'black'} IntakeErrorCode */

// The next two belong to config.js (SPEC 4.1) and move there with task T38 (game).
/** Level at whose working size the framed photo is kept. */
export const PHOTO_LEVEL = 'insane';
/** A camera picture with no byte above this is black. */
const CAMERA_BLACK_MAX = 8;

/** iPad canvas limits (SPEC section 2). */
const MAX_CANVAS_SIDE = 4096;
const MAX_CANVAS_AREA = 4096 * 4096;

const MIN_SOURCE_SIDE = 64;
const PHOTO_QUALITY = 0.9;
const THUMB_QUALITY = 0.85;

/**
 * How long to wait for a late change event after the picker seems to be gone.
 * iOS copies (and may convert, or fetch from iCloud) the photo after its picker
 * closes, so a short wait would throw real picks away. Waiting longer only
 * delays a null, and a new pick ends the wait at once.
 */
const CANCEL_GRACE_MS = 8000;

const MESSAGES = {
  decode: "That file isn't a picture we can open. Try another photo.",
  'too-small': 'That picture is too tiny to paint. Pick a bigger one.',
  memory: 'Your iPad ran out of room for that picture. Close some apps and try again.',
  black: 'The camera sent a black picture. Take one with the Camera app, then choose it here.',
};

/**
 * An Error with a `code` for the program and a `message` fit for a toast.
 * @param {IntakeErrorCode} code
 * @param {unknown} [cause] the underlying error, kept for debugging
 * @param {string} [message] when the usual one does not fit
 * @returns {Error & {code: IntakeErrorCode, cause?: unknown}}
 */
export function intakeError(code, cause, message = MESSAGES[code]) {
  const error = new Error(message);
  error.name = 'IntakeError';
  error.code = code;
  if (cause !== undefined) error.cause = cause;
  return error;
}

// --- picking ----------------------------------------------------------------

/** Settles the pick that is still open, if any. */
let abandonOpenPick = null;

/**
 * True when a closed picker is sure to send a `cancel` event (Safari 16.4).
 * `oncancel` alone proves nothing: Safari has had it since 15.4 for <dialog>.
 * `navigator.userActivation` arrived in the same Safari release as the event.
 */
function hasCancelEvent(input) {
  return 'oncancel' in input && 'userActivation' in navigator;
}

/**
 * Open the camera or the photo library. Call it directly inside a tap handler:
 * the browser ignores the request once the user gesture is over.
 * @param {'camera' | 'library'} source
 * @returns {Promise<File | null>} null when the user backs out
 */
export function pickPhoto(source) {
  // Two pickers cannot be open at once, so an unsettled pick was dismissed
  // without the browser telling us.
  if (abandonOpenPick) abandonOpenPick();

  const input = document.createElement('input');
  input.type = 'file';
  // Never name image/heic here: it changes what iOS converts.
  input.accept = 'image/*';
  if (source === 'camera') input.setAttribute('capture', 'environment');
  input.tabIndex = -1;
  input.setAttribute('aria-hidden', 'true');
  input.style.cssText =
    'position:fixed;left:0;top:0;width:1px;height:1px;opacity:0;pointer-events:none';

  return new Promise((resolve) => {
    let graceTimer = 0;

    const settle = (file) => {
      if (abandonOpenPick !== abandon) return;
      abandonOpenPick = null;
      clearTimeout(graceTimer);
      input.removeEventListener('change', onChange);
      input.removeEventListener('cancel', abandon);
      window.removeEventListener('focus', onReturn);
      window.removeEventListener('pointerdown', onReturn, true);
      input.remove();
      resolve(file);
    };
    const abandon = () => settle(null);
    const onChange = () => settle((input.files && input.files[0]) || null);
    const onReturn = () => {
      clearTimeout(graceTimer);
      graceTimer = setTimeout(onChange, CANCEL_GRACE_MS);
    };

    abandonOpenPick = abandon;
    input.addEventListener('change', onChange);
    input.addEventListener('cancel', abandon);
    if (!hasCancelEvent(input)) {
      window.addEventListener('focus', onReturn);
      // iOS does not always send focus when its picker closes. A touch on the
      // page proves the same thing.
      window.addEventListener('pointerdown', onReturn, true);
    }
    // In the document, because Safari may collect a detached input while the
    // picker is open, and the change event with it.
    document.body.appendChild(input);
    input.click();
  });
}

// --- decoding ---------------------------------------------------------------

/**
 * Turn and crop a photo and pack it as the JPEG that is kept with the painting.
 * It has the Insane working size for every level, so that another level can be
 * painted later without losing detail.
 * @param {Blob} blob
 * @param {Object} [options]
 * @param {Frame | null} [options.frame] null for the whole photo as it is
 * @param {Focus | null} [options.focus] handed on as it is
 * @param {'camera' | 'library'} [options.source] a black picture is refused only from the camera
 * @returns {Promise<FramedPhoto>}
 * @throws an intakeError: 'decode', 'too-small', 'memory' or 'black'; a RangeError for a malformed frame
 */
export async function framePhoto(blob, { frame = null, focus = null, source = 'library' } = {}) {
  const fromCamera = source === 'camera';
  if (fromCamera && blob instanceof Blob && blob.size === 0) throw intakeError('black');
  return withImage(blob, async (img, imgWidth, imgHeight) => {
    const crop = cropOf(imgWidth, imgHeight, frame);
    if (Math.min(crop.width, crop.height) < MIN_SOURCE_SIDE) throw intakeError('too-small');
    const { width, height } = workSize(levelById(PHOTO_LEVEL), crop.width, crop.height);
    const canvas = drawScaled(img, imgWidth, imgHeight, width, height, crop);
    try {
      const { data } = readWorkCanvas(canvas, () => explainBlank(img, imgWidth, imgHeight, crop));
      // The dark corner of a good photo is no camera fault, so a black crop
      // has the whole photo looked at.
      if (fromCamera && isBlack(data) && (!frame || isBlackPhoto(img, imgWidth, imgHeight))) {
        throw intakeError('black');
      }
      const photo = await toJpeg(canvas, PHOTO_QUALITY);
      return { photo, width, height, sourceWidth: crop.width, sourceHeight: crop.height, focus };
    } finally {
      releaseCanvas(canvas);
    }
  });
}

/**
 * Make any level's working image from a framed photo: a fresh one, or the
 * stored photo of a painting as `{photo}`. The JPEG is handed on, not packed again.
 * @param {{photo: Blob, focus?: Focus | null, sourceWidth?: number, sourceHeight?: number}} framed
 * @param {LevelConfig | string} level a level or its id
 * @returns {Promise<WorkImage>} without a source size, the JPEG's own size stands in for it
 * @throws an intakeError: 'decode' or 'memory'
 */
export async function workImageFrom(framed, level) {
  const config = typeof level === 'string' ? levelById(level) : level;
  const { photo, focus = null } = framed;
  return withImage(photo, async (img, imgWidth, imgHeight) => {
    const { sourceWidth = imgWidth, sourceHeight = imgHeight } = framed;
    let { width, height } = workSize(config, sourceWidth, sourceHeight);
    // The JPEG's sides are rounded, so its own Insane size can come out a pixel
    // or two beside it. Resampling for that would only blur.
    if (Math.abs(width - imgWidth) <= 2 && Math.abs(height - imgHeight) <= 2) {
      width = imgWidth;
      height = imgHeight;
    }
    const canvas = drawScaled(img, imgWidth, imgHeight, width, height);
    try {
      const image = readWorkCanvas(canvas, () => explainBlank(img, imgWidth, imgHeight));
      return { image, photo, width, height, sourceWidth, sourceHeight, focus };
    } finally {
      releaseCanvas(canvas);
    }
  });
}

/**
 * framePhoto(blob), then workImageFrom.
 * @param {Blob} blob
 * @param {LevelConfig | string} level a level or its id
 * @returns {Promise<WorkImage>}
 * @throws an intakeError: 'decode', 'too-small' or 'memory'
 */
export async function decodeToWorkImage(blob, level) {
  const config = typeof level === 'string' ? levelById(level) : level;
  return workImageFrom(await framePhoto(blob), config);
}

/**
 * Make a small JPEG. Never enlarges; transparent parts become white.
 * @param {RGBAImage | HTMLCanvasElement | Blob} source a canvas is left as it was
 * @param {number} [longSide] longest side of the result in pixels
 * @returns {Promise<Blob>}
 * @throws an intakeError: 'decode' or 'memory'
 */
export async function thumbFrom(source, longSide = 512) {
  if (source instanceof Blob) {
    return withImage(source, (img, w, h) => encodeThumb(img, w, h, longSide));
  }
  if (source && typeof source.getContext === 'function') {
    return encodeThumb(source, source.width, source.height, longSide);
  }
  if (!isRGBAImage(source)) throw intakeError('decode');

  const canvas = createCanvas(source.width, source.height);
  try {
    const pixels = source.data;
    context2d(canvas).putImageData(new ImageData(
      new Uint8ClampedArray(pixels.buffer, pixels.byteOffset, pixels.length),
      source.width, source.height), 0, 0);
    return await encodeThumb(canvas, source.width, source.height, longSide);
  } finally {
    releaseCanvas(canvas);
  }
}

function isRGBAImage(source) {
  return Boolean(source) && Number.isInteger(source.width) && Number.isInteger(source.height)
    && source.width > 0 && source.height > 0 && ArrayBuffer.isView(source.data)
    && source.data.length === source.width * source.height * 4;
}

async function encodeThumb(source, width, height, longSide) {
  if (!(width > 0 && height > 0)) throw intakeError('decode');
  const scale = Math.min(1, longSide / Math.max(width, height));
  const canvas = drawScaled(source, width, height,
    Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale)));
  try {
    flattenOnWhite(canvas);
    return await toJpeg(canvas, THUMB_QUALITY);
  } finally {
    releaseCanvas(canvas);
  }
}

/** Load a Blob in an <img>, hand it to `use`, and let go of it whatever happens. */
async function withImage(blob, use) {
  if (!(blob instanceof Blob)) throw intakeError('decode');
  const url = URL.createObjectURL(blob);
  const img = new Image();
  try {
    await loadImage(img, url);
    return await use(img, img.naturalWidth, img.naturalHeight);
  } finally {
    img.onload = img.onerror = null;
    // Dropping the source frees the decoded pixels now, not at the next
    // garbage collection. A 48 MP photo holds almost 200 MB.
    img.removeAttribute('src');
    URL.revokeObjectURL(url);
  }
}

/**
 * An <img> rather than createImageBitmap, because Safari's createImageBitmap
 * has ignored or misread the EXIF orientation in several releases.
 */
async function loadImage(img, url) {
  const loaded = new Promise((resolve, reject) => {
    img.onload = resolve;
    img.onerror = () => reject(intakeError('decode'));
  });
  loaded.catch(() => {}); // when decode() succeeds nobody waits for this one
  img.src = url;
  try {
    await img.decode();
  } catch (error) {
    // decode() can refuse a picture that still loads and draws.
    await loaded;
  }
  if (!(img.naturalWidth > 0 && img.naturalHeight > 0)) throw intakeError('decode');
}

// --- framing ----------------------------------------------------------------

/**
 * A crop in whole pixels of the turned picture, so that its size as reported is
 * exactly what was used.
 * @typedef {{turns: number, x: number, y: number, width: number, height: number}} Crop
 */

/** @returns {Crop} the whole picture when there is no frame */
function cropOf(imgWidth, imgHeight, frame = null) {
  if (!frame) return { turns: 0, x: 0, y: 0, width: imgWidth, height: imgHeight };
  const { turns } = frame;
  if (![0, 1, 2, 3].includes(turns)
    || ![frame.x, frame.y, frame.width, frame.height].every(Number.isFinite)) {
    throw new RangeError(`Bad frame ${JSON.stringify(frame)}`);
  }
  const [across, down] = turns % 2 ? [imgHeight, imgWidth] : [imgWidth, imgHeight];
  // Fractions from a pinch can end a hair outside 0..1.
  const edge = (fraction, side) => Math.min(side, Math.max(0, Math.round(fraction * side)));
  const x = edge(frame.x, across);
  const y = edge(frame.y, down);
  return {
    turns, x, y,
    width: edge(frame.x + frame.width, across) - x,
    height: edge(frame.y + frame.height, down) - y,
  };
}

/** Where a picture of w x h lands after each number of clockwise quarter turns. */
const TURNED = [
  () => [1, 0, 0, 1, 0, 0],
  (w, h) => [0, 1, -1, 0, h, 0],
  (w, h) => [-1, 0, 0, -1, w, h],
  (w) => [0, -1, 1, 0, 0, w],
];

/**
 * Fill a canvas of toW x toH with the crop. The whole picture is drawn and the
 * canvas cuts it off. Asking drawImage for a part would leave it to each browser
 * to carry that part through the photo's EXIF rotation.
 */
function drawCrop(ctx, source, sourceW, sourceH, crop, toW, toH) {
  if (!crop.turns && crop.width === sourceW && crop.height === sourceH) {
    ctx.drawImage(source, 0, 0, toW, toH);
    return;
  }
  const scaleX = toW / crop.width;
  const scaleY = toH / crop.height;
  ctx.save();
  ctx.setTransform(scaleX, 0, 0, scaleY, -crop.x * scaleX, -crop.y * scaleY);
  ctx.transform(...TURNED[crop.turns](sourceW, sourceH));
  ctx.drawImage(source, 0, 0, sourceW, sourceH);
  ctx.restore();
}

function isBlack(data) {
  for (let i = 0; i < data.length; i += 4) {
    if (data[i] > CAMERA_BLACK_MAX || data[i + 1] > CAMERA_BLACK_MAX || data[i + 2] > CAMERA_BLACK_MAX) return false;
  }
  return true;
}

function isBlackPhoto(img, imgWidth, imgHeight) {
  const { width, height } = workSize(levelById(PHOTO_LEVEL), imgWidth, imgHeight);
  const canvas = drawScaled(img, imgWidth, imgHeight, width, height);
  try {
    return isBlack(readWorkCanvas(canvas).data);
  } finally {
    releaseCanvas(canvas);
  }
}

// --- canvases ---------------------------------------------------------------

/**
 * A canvas that is known to have the size asked for.
 * @param {number} width
 * @param {number} height
 * @returns {HTMLCanvasElement}
 */
export function createCanvas(width, height) {
  if (!fitsCanvas(width, height)) throw intakeError('memory');
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

/**
 * Give a canvas's memory back at once; Safari is slow to collect it.
 * @param {HTMLCanvasElement} canvas
 */
export function releaseCanvas(canvas) {
  canvas.width = 0;
  canvas.height = 0;
}

/**
 * The canvas's 2D context. A readback canvas must ask for `readback` here, on
 * the first call: later calls cannot change it.
 * @param {HTMLCanvasElement} canvas
 * @param {boolean} [readback]
 * @returns {CanvasRenderingContext2D}
 */
export function context2d(canvas, readback = false) {
  const ctx = canvas.getContext('2d', readback ? { willReadFrequently: true } : undefined);
  // Safari returns null when all canvases together use too much memory.
  if (!ctx) throw intakeError('memory');
  return ctx;
}

function fitsCanvas(width, height) {
  return width <= MAX_CANVAS_SIDE && height <= MAX_CANVAS_SIDE && width * height <= MAX_CANVAS_AREA;
}

/**
 * Sizes to draw through on the way from the source to the target. One drawImage
 * looks at few source pixels per result pixel, so a big reduction in one go
 * turns fine texture into false patterns. Exact halves average every pixel.
 *
 * Built backwards from the target: double until the source size is reached, so
 * that the first draw hardly scales at all and everything after it is a half.
 * When a doubling would break the canvas limit, the first draw goes to the
 * largest canvas allowed instead.
 */
function scaleSteps(sourceW, sourceH, targetW, targetH) {
  const steps = [[targetW, targetH]];
  for (;;) {
    const [w, h] = steps[0];
    if (w >= sourceW && h >= sourceH) return steps;
    const nextW = w < sourceW ? w * 2 : w;
    const nextH = h < sourceH ? h * 2 : h;
    if (!fitsCanvas(nextW, nextH)) {
      const grow = Math.min(MAX_CANVAS_SIDE / nextW, MAX_CANVAS_SIDE / nextH,
        Math.sqrt(MAX_CANVAS_AREA / (nextW * nextH)));
      const capped = [Math.floor(nextW * grow), Math.floor(nextH * grow)];
      if (capped[0] >= w && capped[1] >= h) steps.unshift(capped);
      return steps;
    }
    steps.unshift([nextW, nextH]);
  }
}

/** Returns a new canvas; the caller releases it. The source is not changed. */
function drawScaled(source, sourceW, sourceH, targetW, targetH, crop = cropOf(sourceW, sourceH)) {
  const steps = scaleSteps(crop.width, crop.height, targetW, targetH);
  let from = null;
  let canvas = null;
  try {
    steps.forEach(([w, h], i) => {
      const previous = canvas;
      canvas = null;
      try {
        canvas = createCanvas(w, h);
        const ctx = context2d(canvas, i === steps.length - 1);
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        // Safari 18 throws here on a broken picture; older ones draw nothing.
        if (i === 0) drawCrop(ctx, source, sourceW, sourceH, crop, w, h);
        else ctx.drawImage(from, 0, 0, w, h);
      } finally {
        if (previous) releaseCanvas(previous);
      }
      from = canvas;
    });
    return canvas;
  } catch (error) {
    if (canvas) releaseCanvas(canvas);
    throw error.code === 'memory' ? error : intakeError('decode', error);
  }
}

/** See-through parts would turn black in a JPEG; paper is white. */
function flattenOnWhite(canvas) {
  const ctx = context2d(canvas);
  ctx.save();
  ctx.resetTransform();
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'destination-over';
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.restore();
}

/**
 * Read a finished working canvas, opaque. The canvas stays alive; the caller releases it.
 * @param {HTMLCanvasElement} canvas
 * @param {() => Error} [whyBlank] finds the reason when the canvas came back
 *   blank. Without it that is 'memory': a canvas that got none reads back as
 *   nothing, without an error.
 * @returns {RGBAImage}
 * @throws an intakeError
 */
export function readWorkCanvas(canvas, whyBlank = () => intakeError('memory')) {
  const { width, height } = canvas;
  let data = readPixels(canvas);
  const { blank, opaque } = alphaCheck(data);
  if (blank) throw whyBlank();
  if (!opaque) {
    flattenOnWhite(canvas);
    data = readPixels(canvas);
  }
  return { width, height, data };
}

/**
 * Pack a finished canvas of Insane size as the photo that is kept. The canvas
 * stays alive; the caller releases it.
 * @param {HTMLCanvasElement} canvas
 * @returns {Promise<Blob>} JPEG
 * @throws an intakeError 'memory'
 */
export async function packPhoto(canvas) {
  flattenOnWhite(canvas);
  if (context2d(canvas).getImageData(0, 0, 1, 1).data[3] === 0) throw intakeError('memory');
  return toJpeg(canvas, PHOTO_QUALITY);
}

/**
 * Nothing arrived on the canvas: no memory, or nothing in the picture? A canvas
 * too small to fail tells them apart. Blank there too means a see-through
 * picture or a damaged one, which WebKit loads and then draws as nothing.
 */
function explainBlank(img, imgWidth, imgHeight, crop = cropOf(imgWidth, imgHeight)) {
  const canvas = createCanvas(32, 32);
  try {
    const ctx = context2d(canvas, true);
    drawCrop(ctx, img, imgWidth, imgHeight, crop, 32, 32);
    if (!alphaCheck(readPixels(canvas)).blank) return intakeError('memory');
    ctx.fillRect(0, 0, 1, 1);
    return intakeError(alphaCheck(readPixels(canvas)).blank ? 'memory' : 'decode');
  } finally {
    releaseCanvas(canvas);
  }
}

function readPixels(canvas) {
  try {
    return context2d(canvas, true).getImageData(0, 0, canvas.width, canvas.height).data;
  } catch (error) {
    // SecurityError means the picture may not be read (an SVG with embedded
    // HTML); anything else is a failed allocation.
    throw intakeError(error.name === 'SecurityError' ? 'decode' : 'memory', error);
  }
}

function alphaCheck(data) {
  let blank = true;
  let opaque = true;
  for (let i = 3; i < data.length; i += 4) {
    if (data[i] !== 0) blank = false;
    if (data[i] !== 255) opaque = false;
    if (!blank && !opaque) break;
  }
  return { blank, opaque };
}

function toJpeg(canvas, quality) {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(intakeError('memory'))),
      'image/jpeg', quality);
  });
}
