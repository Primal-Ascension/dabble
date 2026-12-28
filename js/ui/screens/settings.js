/**
 * What opens over Home: the Settings sheet (screens.md 6), the menu of a card and the rename dialog
 * (1.2); the words for an error of the store, which they share with Home; and Home's rules that need
 * no page, kept here because home.js is long enough without them.
 */
import {
  button, field, iconButton, inSafariTab, isTestCopy, menuItem, row, setSwitch, setUnavailable, sheetHead, switchControl,
} from '../components.js';
import { h } from '../dom.js';
import { errorWords } from '../error-words.js';
import { icon } from '../icons.js';

/** Sound says hello with three climbing pops. Closer together, sound.js would drop all but one. */
const HELLO = [[0, 0], [120, 2], [240, 4]];
const TITLE_MAX = 40;
/** Less than this left counts as nearly full: one Insane painting alone needs about 5 MB. */
const LOW_SPACE_BYTES = 50 * 1024 * 1024;
/** How often the tip about the Home Screen may be put away before it only comes when asked for. */
export const TIP_CLOSINGS = 2;

/**
 * The words for an error of the store (screens.md 9.10), one or two lines.
 * @param {(key: string) => string} t
 * @param {any} error
 * @returns {string[]}
 */
export const storeWords = (t, error) => errorWords(t, 'store', error).lines;

/**
 * The small menu beside a card.
 * @param {Object} ctx
 * @param {{title: string, complete: boolean, anchor: HTMLElement, onOpen: () => void,
 *   onRename: () => void, onAgain: () => void, onDelete: () => void}} options
 */
export function openCardMenu(ctx, { title, complete, anchor, onOpen, onRename, onAgain, onDelete }) {
  const item = (testid, icon, text, onTap, danger) => menuItem({
    testid, icon, text: ctx.t(text), danger, onTap: () => { menu.close(); onTap(); } });
  const menu = ctx.sheet({
    testid: 'card-menu', label: title, variant: 'menu', anchor,
    content: h('div', null,
      item('card-menu-open', complete ? 'peek' : 'play', complete ? 'card.view' : 'card.open', onOpen),
      item('card-menu-rename', 'rename', 'card.rename', onRename),
      item('card-menu-again', 'grid', 'card.again', onAgain),
      item('card-menu-delete', 'trash', 'card.delete', onDelete, true)),
  });
}

/**
 * @param {Object} ctx
 * @param {{title: string, onSave: (title: string) => void, onClose: () => void}} options `onSave` only
 *   for a name that is new and not empty
 */
export function openRename(ctx, { title, onSave, onClose }) {
  const { t } = ctx;
  const { el, input } = field({ label: t('rename.label'), value: title, max: TITLE_MAX, testid: 'rename-input' });
  const save = () => {
    const name = input.value.trim();
    if (name && name !== title) onSave(name);
    dialog.close();
  };
  input.addEventListener('keydown', (event) => { if (event.key === 'Enter' && !event.isComposing) save(); });
  const dialog = ctx.sheet({
    testid: 'rename-dialog', label: t('rename.title'), variant: 'dialog', onClose,
    content: h('div', null, h('h2', null, t('rename.title')), el, h('div', { class: 'dialog-actions' },
      button({ text: t('common.cancel'), testid: 'rename-cancel', onTap: () => dialog.close() }),
      button({ text: t('rename.save'), kind: 'paint', testid: 'rename-save', onTap: save }))),
  });
  input.focus({ preventScroll: true });
  input.select();
}

/**
 * @param {Object} ctx
 * @param {Object} home
 * @param {() => (number|null)} home.count paintings; null while the list is not known
 * @param {() => boolean} home.nearlyFull
 * @param {() => void} home.onTidy point out the menus of the cards; the sheet has closed itself
 * @param {() => void} home.onInstall show the tip about the Home Screen; the same
 * @param {() => Promise<boolean>} home.beforeDeleteAll false when nobody knows whether a photo waits in
 *   the draft slot; never rejects
 * @param {() => void} home.onDeleted all paintings are gone
 * @param {() => void} home.onDeleteFailed perhaps some of them are
 * @param {() => void} home.onClose
 * @returns {{refresh: () => void}} `refresh` after the list or the space left has changed
 */
export function openSettings(ctx, { count, nearlyFull, onTidy, onInstall, beforeDeleteAll, onDeleted, onDeleteFailed, onClose }) {
  const { t, settings } = ctx;
  let hello = [];
  let busy = false;

  const isOn = () => settings.get('sound', true) !== false;
  const sound = switchControl({ label: t('settings.sound'), on: isOn(), testid: 'settings-sound', sound: 'none', onTap: flip });
  const showsSpeed = () => settings.get('speed', false) === true;
  const speed = switchControl({
    label: t('settings.speed'), on: showsSpeed(), testid: 'settings-speed', onTap: () => settings.set('speed', !showsSpeed()) });
  const howMany = h('p', { class: 'settings-count', testid: 'settings-count' });
  const low = h('div', { class: 'settings-low', hidden: true },
    h('p', null, t('common.storageLow')),
    button({ text: t('settings.tidy'), size: 's', testid: 'settings-tidy', onTap: () => { sheet.close(); onTidy(); } }));
  const offlineText = h('span');
  const offline = h('p', { class: 'settings-line', testid: 'settings-offline', hidden: true }, icon(isTestCopy() ? 'info' : 'check'), offlineText);
  const deleteAll = button({ text: t('settings.deleteAll'), icon: 'trash', block: true, testid: 'settings-delete-all', onTap: askDeleteAll });
  deleteAll.classList.add('settings-delete');

  const content = h('div', { class: 'settings' },
    sheetHead({ title: t('settings.title'), close: iconButton({ icon: 'close', label: t('common.close'), testid: 'settings-close', onTap: () => sheet.close() }) }),
    row({ text: t('settings.sound'), note: t('settings.soundNote'), noteTestid: 'settings-sound-note', control: sound }),
    h('div', { class: 'settings-paintings' }, howMany, low),
    inSafariTab() && !isTestCopy() && button({
      text: t('settings.install'), icon: 'install', block: true, testid: 'settings-install', onTap: () => { sheet.close(); onInstall(); } }),
    h('div', { class: 'settings-lines' },
      offline,
      h('p', { class: 'settings-line', testid: 'settings-privacy' }, icon('lock'), h('span', null, t('settings.privacy')))),
    row({ text: t('settings.speed'), note: t('settings.speedNote'), control: speed }),
    deleteAll,
    h('p', { class: 'settings-version num', testid: 'settings-version' }, t('settings.version', { version: ctx.config.APP_VERSION })));

  function flip() {
    settings.set('sound', !isOn());
    hello.forEach(clearTimeout);
    if (!isOn()) return;
    ctx.sound.unlock();
    hello = HELLO.map(([ms, streak]) => setTimeout(() => ctx.sound.play('pop', { streak }), ms));
  }

  function refresh() {
    const n = count();
    howMany.textContent = n === null ? '' : n === 0 ? t('settings.none') : t('settings.count', { n });
    setUnavailable(deleteAll, !n);
    low.hidden = !nearlyFull();
  }

  /** Said only when the worker in charge has just confirmed that every file is stored (js/pwa.js). */
  async function refreshOffline() {
    offlineText.textContent = isTestCopy() ? `${t('settings.online')} ${t('home.testCopy')}` : t('settings.offline');
    offline.hidden = !isTestCopy();
    if (!isTestCopy()) offline.hidden = !(await ctx.update.offline());
  }

  async function askDeleteAll() {
    const n = count();
    if (!n || busy) return;
    busy = true;
    try {
      const yes = await ctx.confirm({
        title: t('deleteAll.title', { n }), body: t('deleteAll.body', { n }), ok: t('deleteAll.ok', { n }), cancel: t('deleteAll.cancel', { n }), danger: true });
      if (yes) await removeAll();
    } finally {
      busy = false;
    }
  }

  async function removeAll() {
    const slotKnown = await beforeDeleteAll();
    try {
      if (slotKnown) await ctx.store.removeAll();
      else await removeEach();
    } catch (reason) {
      onDeleteFailed();
      ctx.toast(storeWords(t, reason)[0], { kind: 'error' });
      return;
    }
    ctx.saver.dropAll();
    settings.set('lastPainting', undefined);
    // A waiting photo is not a painting, and this may be its only copy: back into the slot (8.9).
    const draft = ctx.draft.get();
    if (draft) ctx.store.saveDraft(draft.blob, { name: draft.title }).catch((reason) => console.warn('The waiting photo was not stored again', reason));
    sheet.close();
    onDeleted();
    ctx.toast(t('deleteAll.done'));
  }

  /** `store.removeAll` empties the draft slot as well, and with it a photo that was never shown to anybody. */
  async function removeEach() {
    for (const { id } of await ctx.store.list()) {
      await ctx.store.remove(id);
      ctx.saver.drop(id);
    }
  }

  const worker = isTestCopy() ? null : navigator.serviceWorker;
  if (worker) worker.addEventListener('controllerchange', refreshOffline);
  const stopSettings = settings.onChange((key) => {
    if (key === 'sound') setSwitch(sound, isOn());
    if (key === 'speed') setSwitch(speed, showsSpeed());
  });
  refresh();
  refreshOffline();

  const sheet = ctx.sheet({
    testid: 'settings',
    label: t('settings.title'),
    content,
    onClose() {
      stopSettings();
      if (worker) worker.removeEventListener('controllerchange', refreshOffline);
      onClose();
    },
  });
  return { refresh };
}

// ---- Rules without a page, tested by tests/unit/screen-home.test.mjs ---------------------------

/**
 * A painting as Home shows it: what the saver still holds counts more than what the store has.
 * @param {Object} meta PaintingMeta
 * @param {{fields: Object, failed: boolean}|null} pending from `ctx.saver.pending`
 * @returns {Object} the meta with `left` and `unsaved`
 */
export function shownPainting(meta, pending) {
  const shown = { ...meta, ...(pending && pending.fields) };
  if (!shown.thumb) shown.thumb = meta.thumb;
  return { ...shown, left: Math.max(0, meta.regionCount - shown.filledCount), unsaved: Boolean(pending && pending.failed) };
}

/**
 * The order on the wall: paintings the saver still holds first, because the store's times for them are
 * old, and the one that was open last before those; the rest as the store lists them.
 * @param {Object[]} metas
 * @param {(id: string) => boolean} isHeld
 * @param {string|undefined} last the setting `lastPainting`
 * @returns {Object[]}
 */
export function wallOrder(metas, isHeld, last) {
  if (!metas.some((meta) => isHeld(meta.id))) return metas;
  const place = (meta) => (meta.id === last ? 0 : isHeld(meta.id) ? 1 : 2);
  return metas.map((meta, i) => [place(meta), i, meta]).sort((a, b) => a[0] - b[0] || a[1] - b[1]).map((entry) => entry[2]);
}

/** @param {{bytes: number|null, quota: number|null}|null} usage @returns {boolean} */
export const isNearlyFull = (usage) => Boolean(usage) && typeof usage.bytes === 'number' && typeof usage.quota === 'number'
  && usage.quota - usage.bytes < LOW_SPACE_BYTES;

/**
 * Whether the tip about the Home Screen comes by itself: before the first painting until it is put
 * away, and once more after the first finished one.
 * @param {{paintings: Object[], closed: number}} facts `closed` is the setting `installTip`
 * @returns {boolean}
 */
export function tipIsDue({ paintings, closed }) {
  if (paintings.length === 0) return closed < 1;
  return closed < TIP_CLOSINGS && paintings.some((painting) => painting.complete);
}

/**
 * The one notice of the slot, first come first served (screens.md 1.1).
 * @param {{unsaved: boolean, tipAsked: boolean, draft: boolean, tipDue: boolean, count: number|null,
 *   low: boolean, update: boolean}} facts `count` is null while the list is not known
 * @returns {'unsaved'|'draft'|'tip'|'low'|'update'|null}
 */
export function pickNotice({ unsaved, tipAsked, draft, tipDue, count, low, update }) {
  if (tipAsked) return 'tip';
  if (unsaved) return 'unsaved';
  if (draft) return 'draft';
  if (tipDue && count === 0) return 'tip';
  if (low && count > 0) return 'low';
  if (tipDue && count > 0) return 'tip';
  return update ? 'update' : null;
}
