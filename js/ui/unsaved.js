/**
 * The "Not saved" notice (screens.md 7.6), one component for Home, Paint and Done. It shows itself
 * while the saver reports trouble and goes when everything is stored; nobody can close it.
 */
import { button } from './components.js';
import { h, setData } from './dom.js';
import { icon } from './icons.js';
import { t } from './strings.js';

/** Trying again cannot mend these; closing the app and opening it again can. They share their words. */
const STOPPED = ['lost', 'unavailable'];
/** Which reason is told first when paintings failed for different ones. */
const FIRST = [...STOPPED, 'quota'];

/**
 * @param {Object} options
 * @param {{saver: Object, toast: Function}} options.ctx
 * @param {string} options.testid 'home-unsaved' and so on; the buttons get `-retry` and `-room`
 * @param {string} [options.id] speak only of this painting; left out: of all
 * @param {boolean} [options.strip] the short glass form
 * @param {() => void} [options.onRoom] the disk is full and the painter wants to make room
 * @param {() => boolean} [options.canMakeRoom] false when there is no other painting to delete
 * @param {() => boolean} [options.lost] true when the store is known to be lost, whatever the save said
 * @param {(shown: boolean) => void} [options.onChange] after every change of the notice
 * @returns {{el: HTMLElement, shown: boolean, refresh: () => void, destroy: () => void}} call
 *   `destroy` when the screen is left, and `refresh` when an answer of `canMakeRoom` or `lost` changes
 */
export function unsavedNotice({ ctx, testid, id, strip = false, onRoom = () => {}, canMakeRoom = () => true, lost = () => false, onChange = () => {} }) {
  const words = h('span');
  const retry = button({ text: t('common.retry'), size: 's', testid: `${testid}-retry`, onTap: tryAgain });
  const room = button({ text: t('unsaved.room'), size: 's', testid: `${testid}-room`, onTap: () => onRoom() });
  const el = h('div', { class: `notice unsaved is-danger${strip ? ' notice-strip glass' : ''}`, role: 'status', testid, hidden: true },
    h('div', { class: 'notice-main' }, icon('warn'), words), h('div', { class: 'notice-actions' }, retry, room));
  let shown = false;
  let said = null;
  let alive = true;

  const troubles = () => ctx.saver.failed.filter((failed) => id === undefined || failed === id);

  function refresh() {
    const ids = troubles();
    const codes = ids.map((failed) => { const state = ctx.saver.pending(failed); return (state && state.code) || ''; });
    const code = lost() ? 'lost' : FIRST.find((name) => codes.includes(name)) || codes[0] || '';
    const full = code === 'quota';
    const spare = full && canMakeRoom();
    const lines = STOPPED.includes(code) ? [t('unsaved.lost'), t('unsaved.lostNext')]
      : [t(!full ? 'unsaved.text' : spare ? 'unsaved.full' : 'unsaved.only')];
    shown = ids.length > 0;
    el.hidden = !shown;
    setData(el, { code });
    room.hidden = !spare;
    // Said once: writing the same words again would make VoiceOver repeat them after every piece.
    const text = shown ? lines.join('\n') : null;
    if (text !== said) words.replaceChildren(...(shown ? lines.map((line) => h('span', { class: 'notice-line' }, line)) : []));
    said = text;
    onChange(shown);
  }

  async function tryAgain() {
    if (retry.getAttribute('aria-disabled') === 'true') return;
    retry.setAttribute('aria-disabled', 'true');
    await ctx.saver.retry(); // when all is well, the shell says so
    retry.removeAttribute('aria-disabled');
    if (alive && troubles().length > 0) ctx.toast(t('unsaved.still'), { kind: 'error' });
  }

  const off = ctx.saver.onChange(refresh);
  refresh();
  return { el, get shown() { return shown; }, refresh, destroy() { alive = false; off(); } };
}
