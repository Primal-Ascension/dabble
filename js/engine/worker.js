/**
 * The engine's worker: makes one puzzle, then waits to be ended by client.js.
 *
 * Out: {type: 'ready'} once, when it can take work; {type: 'progress', fraction, stage};
 * then {type: 'done', puzzle} or {type: 'error', name, message, stack}.
 * In: {image, size, level, focus, stub}. `size` is null, or what the image is resized to first.
 */
import { puzzleTransferList } from '../core/puzzle.js';
import { generatePuzzle, scaleImage } from './generate.js';

self.onmessage = ({ data: { image, size, level, focus, stub } }) => {
  try {
    const picture = size ? scaleImage(image, size.width, size.height) : image;
    const puzzle = generatePuzzle(picture, level, (fraction, stage) => {
      self.postMessage({ type: 'progress', fraction, stage });
    }, { focus, stub });
    self.postMessage({ type: 'done', puzzle }, puzzleTransferList(puzzle));
  } catch (error) {
    // Field by field: not every Safari we support can copy an Error object.
    self.postMessage({
      type: 'error',
      name: String(error?.name ?? 'Error'),
      message: String(error?.message ?? error),
      stack: String(error?.stack ?? ''),
    });
  }
};

self.postMessage({ type: 'ready' });
