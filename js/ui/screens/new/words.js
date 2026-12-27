/**
 * Errors of a new painting: which step failed goes up together with the error, because that decides
 * which table of ../../error-words.js counts.
 */
import { errorKeys } from '../../error-words.js';

export { errorKeys };

/**
 * Carries an error up together with what failed, so that the screen can find its words.
 */
export class StepError extends Error {
  /** @param {'photo'|'sample'|'store'|'engine'} what @param {any} cause */
  constructor(what, cause) {
    super(`${what}: ${(cause && cause.message) || cause}`);
    this.name = 'StepError';
    this.what = what;
    this.cause = cause;
  }
}

/** @param {'photo'|'sample'|'store'|'engine'} what @param {Promise<T>} work @returns {Promise<T>} @template T */
export const during = (what, work) => work.catch((cause) => {
  throw cause instanceof StepError || (cause && cause.name === 'AbortError') ? cause : new StepError(what, cause);
});

/**
 * The lines to show, and a note on the console.
 * @param {(key: string) => string} t
 * @param {any} error a StepError, or anything else
 * @returns {{code: string, lines: string[]}}
 */
export function wordsFor(t, error) {
  const { what, cause } = error instanceof StepError ? error : { what: 'engine', cause: error };
  const { code, keys, known } = errorKeys(what, cause);
  if (known) console.warn(`New painting, ${what}:`, cause);
  else console.error(`New painting, ${what}:`, cause);
  return { code, lines: keys.map((key) => t(key)) };
}
