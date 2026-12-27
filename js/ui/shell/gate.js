/**
 * Which screen may show before the store has answered for the first time (rulings-round5.md, X2).
 *
 * Only Home can do without the store, so only Home shows while it is still opening, and only when that
 * takes longer than `BOOT_HOME_MS`. Every other screen is held back, whether it is the first one, a tap
 * or a move in the history asked for it: what is on show stays until the answer is there. The history has
 * moved by then, so Back in the meantime goes Home as always, and the newest wish is the one that counts.
 */
import { HOME } from './routes.js';

/** Home does not wait longer than this for the store. Quicker than that, and it opens with its list. */
export const BOOT_HOME_MS = 300;

/**
 * @param {Object} parts
 * @param {(address: string, state: any) => void} parts.mount shows a screen now
 * @param {{closeLayer: (n: number) => Promise<void>, inTurn: (work: () => void) => Promise<void>, depth: number}} parts.nav
 * @param {number} [parts.homeMs] for tests
 */
export function createGate({ mount, nav, homeMs = BOOT_HOME_MS }) {
  let answered = false;
  let homeMay = false;
  /** The screen that is held back. @type {{address: string, state: any}|null} */
  let held = null;

  const may = (address) => answered || (homeMay && address === HOME);

  async function letIn() {
    if (!held || !may(held.address)) return;
    // Something may have been opened over Home while the painter waited; it goes as with any change of screen.
    if (nav.depth > 0) await nav.closeLayer(nav.depth);
    // In turn with the moves of the history, because a screen may navigate while it is being mounted.
    await nav.inTurn(() => {
      if (!held || !may(held.address)) return;
      const { address, state } = held;
      held = null;
      mount(address, state);
    });
  }

  const timer = setTimeout(() => { homeMay = true; letIn(); }, homeMs);

  return {
    /** Shows this screen, now or as soon as it may. */
    show(address, state) {
      held = null;
      if (may(address)) mount(address, state);
      else held = { address, state };
    },
    /** The store is open, or has said why not. From now on nothing is held back. */
    open() {
      clearTimeout(timer);
      answered = true;
      return letIn();
    },
  };
}
