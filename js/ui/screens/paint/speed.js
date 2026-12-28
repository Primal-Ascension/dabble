/**
 * The speed line (Settings, "Show speed"): how smoothly the picture moves on this very iPad, because that cannot
 * be measured from anywhere else. It takes no taps. Switched off, nothing here runs.
 */
import { h } from '../../dom.js';

const RATE_MS = 1000;
const LONGEST_MS = 5000;
/** The words change this often: often enough to follow, seldom enough to read and to cost nothing. */
const WRITE_MS = 250;

/**
 * Counts frames. Pure: it is told the time.
 * @returns {{add: (now: number) => void, read: () => {fps: number, longest: number}, reset: () => void}} `fps` frames
 *   of the last second, `longest` the longest frame of the last five, in ms
 */
export function createFrameMeter() {
  let ends = [];
  return {
    add(now) {
      ends.push(now);
      // One frame more than the time asks for: the oldest is where the next one begins.
      let old = 0;
      while (old + 1 < ends.length && ends[old + 1] <= now - LONGEST_MS) old++;
      if (old > 0) ends = ends.slice(old);
    },
    read() {
      if (ends.length < 2) return { fps: 0, longest: 0 };
      const now = ends[ends.length - 1];
      let fps = 0;
      let longest = 0;
      for (let i = 1; i < ends.length; i++) {
        if (ends[i] > now - RATE_MS) fps++;
        longest = Math.max(longest, ends[i] - ends[i - 1]);
      }
      return { fps, longest: Math.round(longest) };
    },
    reset() { ends = []; },
  };
}

/**
 * Shows the line when the setting asks for it.
 * @param {{ctx: Object, view: import('../../../paint/view.js').PaintView, parent: HTMLElement}} options
 * @returns {() => void} takes it away
 */
export function createSpeedLine({ ctx, view, parent }) {
  if (ctx.settings.get('speed', false) !== true) return () => {};
  const el = h('p', { class: 'paint-speed num', testid: 'paint-speed', 'aria-hidden': 'true' });
  const meter = createFrameMeter();
  let written = -Infinity;
  let frame = requestAnimationFrame(tick);

  function tick(now) {
    frame = requestAnimationFrame(tick);
    meter.add(now);
    if (now - written < WRITE_MS) return;
    written = now;
    const redraw = Math.round(view.stats.sharpMs);
    el.textContent = ctx.t('paint.speed', { ...meter.read(), redraw });
  }

  // While the app is away there are no frames, and that is not a slow one.
  document.addEventListener('visibilitychange', meter.reset);
  parent.append(el);
  return () => {
    cancelAnimationFrame(frame);
    document.removeEventListener('visibilitychange', meter.reset);
    el.remove();
  };
}
