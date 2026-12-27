/**
 * The page's side of the engine (SPEC 6.3): one worker for each puzzle, ended as soon as the
 * answer is there, so that an Insane run leaves no memory behind.
 */
import { PREVIEW_LIMIT_MS, levelById, workSize } from '../config.js';

/** @typedef {import('../core/puzzle.js').RGBAImage} RGBAImage */
/** @typedef {import('../core/puzzle.js').Puzzle} Puzzle */

/** Why a puzzle could not be made. The message is for the console; screens go by `code`. */
export class EngineError extends Error {
  /**
   * @param {'engine' | 'memory'} code 'memory' when an allocation failed
   * @param {string} message
   * @param {unknown} [cause]
   */
  constructor(code, message, cause) {
    super(message);
    this.name = 'EngineError';
    this.code = code;
    this.cause = cause;
  }
}

/**
 * Make a puzzle without blocking the page.
 * @param {RGBAImage} image at the level's working size. It is copied: the caller keeps its pixels.
 * @param {string} levelId
 * @param {Object} [options]
 * @param {(fraction: number, stage: string) => void} [options.onProgress] as in generatePuzzle
 * @param {AbortSignal} [options.signal] ends the worker
 * @param {import('./focus.js').Focus | null} [options.focus]
 * @param {boolean} [options.stub=false] use the stub engine
 * @returns {Promise<Puzzle>} rejects with a DOMException named AbortError after `signal`, else
 *   with an EngineError
 */
export function generateInWorker(image, levelId, { onProgress, signal, focus = null, stub = false } = {}) {
  return runWorker(() => ({
    image: { width: image.width, height: image.height, data: image.data.slice() },
    size: null,
    level: levelById(levelId),
    focus,
    stub,
  }), { onProgress, signal });
}

/**
 * Make the puzzle of a part of a picture, its pieces as large as in the whole puzzle at that
 * level: for a level card. Falls back on the stub engine when the real one fails or is slow. Ask
 * for one at a time.
 * @param {RGBAImage} image the whole framed picture, at any size; not changed
 * @param {{x: number, y: number, width: number, height: number}} crop in whole pixels of `image`
 * @param {string} levelId
 * @param {{signal?: AbortSignal, stub?: boolean}} [options]
 * @returns {Promise<Puzzle>} rejects with a DOMException named AbortError after `signal`, or with
 *   an EngineError when the stub failed too
 */
export async function previewLevel(image, crop, levelId, { signal, stub = false } = {}) {
  if (!stub) {
    try {
      return await runWorker(() => previewJob(image, crop, levelId, false), { signal, limitMs: PREVIEW_LIMIT_MS });
    } catch (error) {
      if (error.name === 'AbortError') throw error;
    }
  }
  return runWorker(() => previewJob(image, crop, levelId, true), { signal });
}

/** Cuts the crop out here, so that only its pixels travel; the worker does the scaling. */
function previewJob(image, { x, y, width, height }, levelId, stub) {
  if (![x, y, width, height].every(Number.isInteger) || x < 0 || y < 0 || width < 1 || height < 1
    || x + width > image.width || y + height > image.height) {
    throw new RangeError(`The crop ${width} x ${height} at (${x}, ${y}) is not in the picture, `
      + `which is ${image.width} x ${image.height}`);
  }
  const data = new Uint8ClampedArray(width * height * 4);
  for (let row = 0; row < height; row++) {
    const from = ((y + row) * image.width + x) * 4;
    data.set(image.data.subarray(from, from + width * 4), row * width * 4);
  }
  const level = levelById(levelId);
  const whole = workSize(level, image.width, image.height);
  const share = (width * height) / (image.width * image.height);
  return {
    image: { width, height, data },
    size: {
      width: Math.max(1, Math.round((width * whole.width) / image.width)),
      height: Math.max(1, Math.round((height * whole.height) / image.height)),
    },
    level: { ...level, targetRegions: Math.max(1, Math.round(level.targetRegions * share)) },
    focus: null,
    stub,
  };
}

/**
 * Start a worker, give it one job, and end it whatever happens.
 * @param {() => Object} makeJob the message for worker.js; its image data is new and moves there
 * @param {Object} options
 * @param {Function} [options.onProgress]
 * @param {AbortSignal} [options.signal]
 * @param {number} [options.limitMs] time allowed from the moment the worker is ready
 */
function runWorker(makeJob, { onProgress, signal, limitMs }) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(abortError());
      return;
    }
    let worker = null;
    let timer = 0;
    const onAbort = () => finish(reject, abortError());
    const finish = (settle, value) => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      if (worker) {
        // Messages already on their way must not reach a caller who has had the answer.
        worker.onmessage = worker.onerror = worker.onmessageerror = null;
        worker.terminate();
      }
      settle(value);
    };
    const fail = (error) => finish(reject, asEngineError(error));

    try {
      // Copied now, not when the worker is ready: the caller may reuse the pixels straight away.
      const job = makeJob();
      worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module', name: 'dabble-engine' });
      worker.onmessage = ({ data: message }) => {
        if (message.type === 'progress') {
          onProgress?.(message.fraction, message.stage);
        } else if (message.type === 'done') {
          finish(resolve, message.puzzle);
        } else if (message.type === 'error') {
          fail(message);
        } else if (message.type === 'ready') {
          if (limitMs !== undefined) {
            timer = setTimeout(() => fail(new Error(`not done after ${limitMs} ms`)), limitMs);
          }
          try {
            worker.postMessage(job, [job.image.data.buffer]);
          } catch (error) {
            fail(error);
          }
        }
      };
      worker.onerror = (event) => {
        event.preventDefault(); // it is handled here
        // No message at all means that the file, or one it imports, did not load.
        fail(new Error(event.message || 'the worker did not load'));
      };
      worker.onmessageerror = () => fail(new Error('a message could not be read'));
      signal?.addEventListener('abort', onAbort);
    } catch (error) {
      fail(error);
    }
  });
}

const abortError = () => new DOMException('The puzzle was canceled', 'AbortError');

/**
 * @param {{name?: string, message: string, stack?: string}} error an Error, or its fields as the
 *   worker sent them
 */
function asEngineError(error) {
  let cause = error;
  if (!(error instanceof Error) && !(error instanceof DOMException)) {
    cause = new Error(error.message);
    cause.name = error.name;
    cause.stack = error.stack;
  }
  // Browsers have no type for a failed allocation, only words: "Array buffer allocation failed",
  // "Out of memory", "Data cannot be cloned, out of memory".
  const code = /out of memory|allocation/i.test(cause.message) ? 'memory' : 'engine';
  return new EngineError(code, `The engine failed: ${cause.message}`, cause);
}
