/**
 * Paint's top bar (screens.md 4.2, 4.8): the way out, how far the painting is, and the four tools.
 */
import { h, setData } from '../../dom.js';
import { iconButton, paintLine } from '../../components.js';
import { icon } from '../../icons.js';
import { paintMix } from '../../paint-look.js';

/** Let go of the photo within this time, and it was a tap: say how it is done. */
const PEEK_TAP_MS = 250;
/** A finger that holds the photo up may slip this far off the button. */
const PEEK_SLIP_PX = 12;
/** Where 1% is a hundred taps, people need to see that they are moving. */
const FINE_LEVELS = ['ultra', 'insane'];

/** @param {string} level its id @returns {number} decimals of the percentage */
export const percentDecimals = (level) => (FINE_LEVELS.includes(level) ? 1 : 0);

/**
 * @param {Object} options
 * @param {Object} options.ctx
 * @param {() => void} options.onHint
 * @param {() => void} options.onFit
 * @param {(on: boolean) => void} options.onPeek show the photo, or the painting again
 * @returns {{el: HTMLElement, setPainting: Function, setProgress: Function, setPhoto: (there: boolean) => void,
 *   nudgeHint: () => void, endPeek: () => void, destroy: () => void}}
 */
export function createTopbar({ ctx, onHint, onFit, onPeek }) {
  const { t, format, settings, sound } = ctx;

  const title = h('b');
  const level = h('span');
  const name = h('div', { class: 'island-title', testid: 'paint-title' }, title, ' ', level);
  const back = iconButton({ icon: 'back', label: t('common.back'), testid: 'paint-back', onTap: () => ctx.back() });

  const percent = h('b', { class: 'num', testid: 'paint-percent', 'aria-hidden': true });
  const line = paintLine();
  const left = h('span', { class: 'num', testid: 'paint-left', 'aria-hidden': true });
  const progress = h('div', {
    class: 'island island-progress glass', role: 'progressbar', testid: 'paint-progress', 'aria-valuemin': 0,
  }, percent, line.el, left);

  const hint = iconButton({ icon: 'hint', label: t('paint.hint'), testid: 'paint-hint', sound: 'zoom', onTap: onHint });
  const fit = iconButton({ icon: 'fit', label: t('paint.fit'), testid: 'paint-fit', sound: 'zoom', onTap: onFit });
  const peek = iconButton({ icon: 'peek', label: t('paint.peek'), pressed: false, testid: 'paint-peek' });
  const mute = iconButton({ icon: 'sound', label: t('paint.soundOn'), pressed: true, testid: 'paint-sound', sound: 'none', onTap: turnSound });
  mute.classList.add('paint-sound');
  hint.addEventListener('animationend', () => hint.classList.remove('is-swelling'));

  const el = h('header', { class: 'topbar', role: 'group', testid: 'paint-topbar' },
    h('div', { class: 'island glass' }, back, name), progress, h('div', { class: 'island glass paint-tools' }, hint, fit, peek, mute));

  // ---- Sound ----

  function showSound() {
    const on = settings.get('sound', true);
    mute.setAttribute('aria-pressed', String(on));
    mute.setAttribute('aria-label', t(on ? 'paint.soundOn' : 'paint.soundOff'));
    mute.replaceChildren(icon(on ? 'sound' : 'mute'));
  }

  function turnSound() {
    const on = !settings.get('sound', true);
    settings.set('sound', on); // the shell passes it on before `set` returns
    if (on) sound.play('pop', { streak: 0 });
  }

  const stopSound = settings.onChange((key) => { if (key === 'sound') showSound(); });
  showSound();

  // ---- Peek ----

  let hold = null; // {by, at}: the finger (its pointerId) or 'key' that holds the photo up, and since when

  function startPeek(by) {
    if (hold) return;
    hold = { by, at: performance.now() };
    peek.setAttribute('aria-pressed', 'true');
    onPeek(true);
  }

  function endPeek({ letGo = false } = {}) {
    if (!hold) return;
    const tapped = letGo && performance.now() - hold.at < PEEK_TAP_MS;
    hold = null;
    peek.setAttribute('aria-pressed', 'false');
    onPeek(false);
    if (tapped) ctx.toast(t('paint.peekHelp'));
  }

  const endedBy = (letGo) => (event) => { if (hold && hold.by === event.pointerId) endPeek({ letGo }); };
  const listeners = {
    pointerdown(event) {
      if (event.button > 0) return;
      sound.unlock();
      startPeek(event.pointerId);
      peek.setPointerCapture(event.pointerId);
    },
    pointermove(event) {
      if (!hold || hold.by !== event.pointerId) return;
      const box = peek.getBoundingClientRect();
      if (event.clientX < box.left - PEEK_SLIP_PX || event.clientX > box.right + PEEK_SLIP_PX
        || event.clientY < box.top - PEEK_SLIP_PX || event.clientY > box.bottom + PEEK_SLIP_PX) endPeek();
    },
    pointerup: endedBy(true),
    pointercancel: endedBy(false),
    lostpointercapture: endedBy(false),
    contextmenu: (event) => event.preventDefault(),
    keydown(event) {
      if (event.key !== ' ') return;
      event.preventDefault();
      if (!event.repeat) startPeek('key');
    },
    keyup(event) {
      if (event.key !== ' ') return;
      event.preventDefault();
      if (hold && hold.by === 'key') endPeek({ letGo: true });
    },
    blur() { if (hold && hold.by === 'key') endPeek(); },
    // Enter, and VoiceOver's double tap, cannot hold anything: say how it is done.
    click(event) { if (event.detail === 0) ctx.toast(t('paint.peekHelp')); },
  };
  for (const [type, listener] of Object.entries(listeners)) peek.addEventListener(type, listener);

  return {
    el,

    /** @param {{title: string, level: string}} meta */
    setPainting(meta) {
      const known = ctx.config.LEVELS.find((one) => one.id === meta.level);
      title.textContent = meta.title;
      level.textContent = known ? known.name : meta.level;
      el.setAttribute('aria-label', meta.title);
    },

    /**
     * @param {{filled: number, total: number, level: string, colors: string[], painted: ArrayLike<number>}}
     *   facts `painted`: pieces painted by colour
     * @returns {string} the percentage as it shows
     */
    setProgress({ filled, total, level: id, colors, painted }) {
      const rest = total - filled;
      const share = format.percent(filled, total, percentDecimals(id));
      percent.textContent = t('paint.percent', { percent: share });
      left.textContent = rest === 1 ? t('paint.lastOne') : t('paint.left', { left: rest });
      line.set(filled / total, paintMix(colors, painted));
      progress.setAttribute('aria-valuemax', String(total));
      progress.setAttribute('aria-valuenow', String(filled));
      progress.setAttribute('aria-label', t('paint.progressAria', { percent: share, left: rest }));
      setData(progress, { left: rest });
      return share;
    },

    setPhoto(there) { peek.hidden = !there; },

    /** The painter may be stuck: the button swells once. */
    nudgeHint() { hint.classList.add('is-swelling'); },

    /** Also for the background: the photo goes, nothing is said. */
    endPeek: () => endPeek(),

    destroy() { stopSound(); },
  };
}
