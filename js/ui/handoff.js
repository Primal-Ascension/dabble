// One-slot hand-over between two screens. Paint leaves the finished picture here for Done.
let slot = null;
function release() {
  const old = slot; slot = null;
  if (old && old.value && typeof old.value.release === 'function') { try { old.value.release(); } catch { /* nothing to do */ } }
}
/** Leaves `value` for the screen that opens `key` next. Whatever lay there before is released. */
export function put(key, value) { release(); slot = { key: String(key), value }; }
/** The value for `key`, left in place. For tests. */
export function peek(key) { return slot && slot.key === String(key) ? slot.value : null; }
/** The value for `key`, taken out. The taker releases it when done. Null when there is none. */
export function take(key) { if (!slot || slot.key !== String(key)) return null; const { value } = slot; slot = null; return value; }
/** Empties the slot and releases what lay there. */
export function clear() { release(); }
