/**
 * A very small event emitter for modules that have no DOM.
 */

/**
 * @typedef {Object} Emitter
 * @property {(type: string, fn: (payload: any) => void) => (() => void)} on
 *   add a handler; returns a function that removes it
 * @property {(type: string, fn: (payload: any) => void) => (() => void)} once
 *   like `on`, but the handler runs at most one time
 * @property {(type: string, payload?: any) => void} emit
 *   call the handlers for `type` in the order they were added
 * @property {() => void} clear remove every handler
 */

/**
 * Create an emitter.
 *
 * Handlers may add or remove handlers while an event is being sent: a removed one is not called
 * any more, an added one is first called for the next event. If a handler throws, the error goes
 * to the console and the remaining handlers still run.
 * @returns {Emitter}
 */
export function createEmitter() {
  /** @type {Map<string, {fn: Function, once: boolean, active: boolean}[]>} */
  const handlers = new Map();

  function remove(type, entry) {
    if (!entry.active) return;
    entry.active = false;
    // Replace the list rather than splice it: emit() may be walking the old one.
    const rest = handlers.get(type).filter((e) => e !== entry);
    if (rest.length > 0) handlers.set(type, rest);
    else handlers.delete(type);
  }

  function add(type, fn, once) {
    if (typeof fn !== 'function') throw new TypeError(`Handler for "${type}" is not a function`);
    const entry = { fn, once, active: true };
    handlers.set(type, [...(handlers.get(type) || []), entry]);
    return () => remove(type, entry);
  }

  return {
    on: (type, fn) => add(type, fn, false),
    once: (type, fn) => add(type, fn, true),
    emit(type, payload) {
      const list = handlers.get(type);
      if (!list) return;
      for (const entry of list) {
        if (!entry.active) continue;
        // Removed before the call, so a handler that emits the same event does not run twice.
        if (entry.once) remove(type, entry);
        try {
          entry.fn(payload);
        } catch (err) {
          console.error(`Handler for "${type}" failed`, err);
        }
      }
    },
    clear() {
      for (const list of handlers.values()) for (const entry of list) entry.active = false;
      handlers.clear();
    },
  };
}
