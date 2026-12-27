/**
 * The words for an error, by its code (screens.md 9.10), for every screen. What failed decides which
 * table counts, because `memory` comes from both the intake and the engine. An error's own message is
 * for the console and never on the screen.
 */

const KEYS = {
  photo: {
    decode: ['error.photo.decode'],
    'too-small': ['error.photo.tooSmall'],
    memory: ['error.photo.memory'],
    black: ['error.photo.black'],
  },
  sample: { decode: ['error.sample.decode'], memory: ['error.photo.memory'] },
  store: {
    quota: ['error.store.quota'],
    unavailable: ['error.store.unavailable', 'error.store.unavailableNext'],
    lost: ['error.store.lost', 'error.store.lostNext'],
    io: ['error.store.io'],
  },
  engine: { engine: ['gen.error.engine'], memory: ['gen.error.memory'], stuck: ['gen.error.stuck'] },
};
/** What an error without a known code counts as. */
const DEFAULTS = { photo: 'decode', sample: 'decode', store: 'io', engine: 'engine' };

/**
 * @param {'photo'|'sample'|'store'|'engine'} what
 * @param {any} error
 * @returns {{code: string, keys: string[], known: boolean}} keys of one or two lines in the copy deck
 */
export function errorKeys(what, error) {
  const table = KEYS[what];
  const given = error && error.code;
  const known = typeof given === 'string' && Object.prototype.hasOwnProperty.call(table, given);
  const code = known ? given : DEFAULTS[what];
  return { code, keys: table[code], known };
}

/**
 * The lines to show. An error without a known code goes to the console in full.
 * @param {(key: string) => string} t
 * @param {'photo'|'sample'|'store'|'engine'} what
 * @param {any} error
 * @returns {{code: string, lines: string[]}} a panel shows every line, a toast only the first
 */
export function errorWords(t, what, error) {
  const { code, keys, known } = errorKeys(what, error);
  if (!known) console.error('An error without a known code', error);
  return { code, lines: keys.map((key) => t(key)) };
}
