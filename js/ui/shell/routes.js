/** The app's addresses (SPEC 8.6). Pure. */

export const HOME = '#/';
const QUERY_KEYS = ['sample', 'from', 'level'];

/**
 * @param {string} address the hash, with its query
 * @returns {{name: 'home'|'new'|'paint'|'done', path: string, params: Object, query: Object}|null}
 *   null for an address the app does not know. `path` is the address without its query.
 */
export function parseRoute(address) {
  const [path, search = ''] = splitOnce(address || HOME, '?');
  if (path === '#' || path === HOME) return { name: 'home', path: HOME, params: {}, query: {} };
  if (path === '#/new') {
    const given = new URLSearchParams(search);
    const query = {};
    for (const key of QUERY_KEYS) if (given.get(key)) query[key] = given.get(key);
    return { name: 'new', path, params: {}, query };
  }
  const match = path.match(/^#\/(paint|done)\/([^/]+)$/);
  if (!match) return null;
  try {
    return { name: match[1], path, params: { id: decodeURIComponent(match[2]) }, query: {} };
  } catch {
    return null; // a stray % sign
  }
}

function splitOnce(text, mark) {
  const at = text.indexOf(mark);
  return at < 0 ? [text] : [text.slice(0, at), text.slice(at + 1)];
}

/**
 * @param {string} address
 * @returns {string} the address itself, or Home for one the app does not know
 */
export function knownAddress(address) {
  const route = parseRoute(address);
  return !route || route.name === 'home' ? HOME : address;
}
