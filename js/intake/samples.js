/**
 * The built-in pictures. Each is drawn by code in its own module, which is
 * loaded only when somebody first needs that picture.
 */
import { levelById, workSize } from '../config.js';
import {
  PHOTO_LEVEL, context2d, createCanvas, intakeError, packPhoto, readWorkCanvas, releaseCanvas, thumbFrom,
} from './image.js';

/** The size the pictures are designed at. */
const SOURCE_WIDTH = 1800;
const SOURCE_HEIGHT = 1350;

/** Literal paths, so tools that list the app's files for offline use find them. */
const LOADERS = {
  balloons: () => import('./samples/balloons.js'),
  macaw: () => import('./samples/macaw.js'),
  harbour: () => import('./samples/harbour.js'),
  koi: () => import('./samples/koi.js'),
};

/**
 * Titles are repeated here so that a menu can show them without loading the
 * pictures. tests/e2e/test_intake.py checks that they match the modules.
 * @type {ReadonlyArray<Readonly<{id: string, title: string}>>}
 */
export const SAMPLES = Object.freeze([
  { id: 'balloons', title: 'Balloon festival' },
  { id: 'macaw', title: 'Scarlet macaw' },
  { id: 'harbour', title: 'Harbor town' },
  { id: 'koi', title: 'Koi pond' },
].map((sample) => Object.freeze(sample)));

/** @type {Map<string, Promise<Blob>>} by id and size */
const thumbs = new Map();

/**
 * Draw a built-in picture as the working image for a level, and once more at
 * Insane size for the photo that is kept. A sample is already composed: it has
 * no frame, and `focus` is null (a spot the painter sets stays with the caller).
 * @param {string} id
 * @param {import('../config.js').LevelConfig | string} level a level or its id
 * @returns {Promise<import('./image.js').WorkImage>}
 * @throws an intakeError: 'memory', or 'decode' when the picture did not load or draw
 */
export async function renderSample(id, level) {
  const config = typeof level === 'string' ? levelById(level) : level;
  const { width, height } = workSize(config, SOURCE_WIDTH, SOURCE_HEIGHT);
  const full = workSize(levelById(PHOTO_LEVEL), SOURCE_WIDTH, SOURCE_HEIGHT);
  let image;
  let photo = null;
  // One after the other, so that only one of the two canvases is alive.
  let canvas = await drawSample(id, width, height, true);
  try {
    image = readWorkCanvas(canvas);
    if (width === full.width && height === full.height) photo = await packPhoto(canvas);
  } finally {
    releaseCanvas(canvas);
  }
  if (!photo) {
    canvas = await drawSample(id, full.width, full.height, false);
    try {
      photo = await packPhoto(canvas);
    } finally {
      releaseCanvas(canvas);
    }
  }
  return { image, photo, width, height, sourceWidth: SOURCE_WIDTH, sourceHeight: SOURCE_HEIGHT, focus: null };
}

/**
 * A small JPEG of a built-in picture, drawn once and then remembered.
 * @param {string} id
 * @param {number} [longSide]
 * @returns {Promise<Blob>}
 */
export function sampleThumb(id, longSide = 512) {
  const key = `${id}@${longSide}`;
  let thumb = thumbs.get(key);
  if (!thumb) {
    thumb = drawThumb(id, longSide);
    thumbs.set(key, thumb);
    // A failure (no memory just now) must not stick.
    thumb.catch(() => thumbs.delete(key));
  }
  return thumb;
}

async function drawThumb(id, longSide) {
  // Drawn at twice the size: hairlines survive shrinking better than being
  // drawn thinner than a pixel.
  const width = Math.min(4096, longSide * 2);
  const canvas = await drawSample(id, width, Math.round((width * SOURCE_HEIGHT) / SOURCE_WIDTH), false);
  try {
    return await thumbFrom(canvas, longSide);
  } finally {
    releaseCanvas(canvas);
  }
}

/** Returns a new canvas; the caller releases it. */
async function drawSample(id, width, height, readback) {
  if (!Object.prototype.hasOwnProperty.call(LOADERS, id)) throw new Error(`Unknown sample "${id}"`);
  let picture;
  try {
    ({ default: picture } = await LOADERS[id]());
  } catch (error) {
    throw notLoaded(error);
  }
  const canvas = createCanvas(width, height);
  try {
    picture.draw(context2d(canvas, readback), width, height);
    return canvas;
  } catch (error) {
    releaseCanvas(canvas);
    throw error.name === 'IntakeError' ? error : notLoaded(error);
  }
}

function notLoaded(cause) {
  return intakeError('decode', cause, "That picture didn't load. Please try again.");
}
