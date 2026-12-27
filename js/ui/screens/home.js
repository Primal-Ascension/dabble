/**
 * Home: start a painting or carry on with one (screens.md 1, 7.3, 7.5, 8.1, 8.3, 8.9).
 *
 * Everything on it follows from a few facts (the list, what the saver holds, the waiting photo, the
 * space left), so there is one `render()`, which may run at any time and only touches what changed.
 * What opens over it is in settings.js, with the rules that need no page.
 */
import {
  art, button, emptyPanel, errorPanel, iconButton, inSafariTab, installTip, isTestCopy, notice,
  sampleCard, setUnavailable, testCopyNotice, tile,
} from '../components.js';
import { h, onLongPress, reducedMotion, setData } from '../dom.js';
import { icon, logo } from '../icons.js';
import { unsavedNotice } from '../unsaved.js';
import {
  TIP_CLOSINGS, isNearlyFull, openCardMenu, openRename, openSettings, pickNotice, shownPainting, storeWords, tipIsDue, wallOrder,
} from './settings.js';

/** Placeholders only when the list is slow; a flash of grey looks like a fault. */
const GHOSTS_AFTER_MS = 200;
const TIDY_MS = 2000;
const LETTER_MS = 520;
const URL_REST_MS = 10000;
const DRAFT_THUMB_PX = 180;

// ---- The screen --------------------------------------------------------------------------------

/** True once the draft slot has answered; nobody asks again until the app starts anew (8.1). */
let slotRead = false;

/** @param {HTMLElement} root @param {Object} ctx @param {Object} route @returns {{unmount: () => void, show: () => void}} */
export function mount(root, ctx, route) {
  const { t, format, saver, settings } = ctx;
  const gone = route.signal;

  /** The list from the store; null while it is not known. @type {Object[]|null} */
  let metas = null;
  /** Why there is no list. @type {{code: string}|null} */
  let error = null;
  let usage = null;
  let tipAsked = false;
  let updating = false;
  let tidyWanted = Boolean(route.state && route.state.tidy);
  let tidyTimer = 0;
  /** The list is asked for anew after every change; only the answer to the newest question counts. */
  let calls = 0;
  let latest = Promise.resolve();
  let reading = false;
  let settingsSheet = null;
  /** What the saver held at the last look: a state it has let go is in the store by now. */
  let held = new Map();
  /** What it has let go since the list was read. The list still has the old numbers and the old place. */
  const landed = new Map();
  /** New names on their way to the store, by painting. @type {Map<string, {title: string}>} */
  const names = new Map();
  /** @type {Map<string, {sign: string, parts: Object, url: string|null, picture: any}>} */
  const tiles = new Map();
  const urls = new Set();

  // ---- pictures

  const urlOf = (blob) => { const url = URL.createObjectURL(blob); urls.add(url); return url; };
  // Not at once: a picture that is still being read would be reported as missing.
  const letGo = (url) => { if (url && urls.delete(url)) setTimeout(() => URL.revokeObjectURL(url), URL_REST_MS); };

  // ---- the start band

  const name = h('div', { class: 'home-name', role: 'img', testid: 'home-name', label: t('app.name'), onclick: playLetter }, logo());
  /** While paintings cannot be kept none is offered: a tap says why (1.3). */
  const unlessBlocked = (go) => (event) => {
    if (isBlocked()) ctx.toast(storeWords(t, error)[0], { kind: 'error' });
    else go(event);
  };
  // Straight in the tap: the browser opens no picker later than that.
  const pick = (source) => unlessBlocked(() => {
    ctx.intake.pickPhoto(source).then((file) => {
      if (!file || gone.aborted) return;
      markTaken(source === 'camera' ? camera : library);
      ctx.navigate('#/new', { state: { file, source } });
    }, (reason) => console.warn('The picker failed', reason));
  });
  const camera = button({ text: t('home.camera'), icon: 'camera', kind: 'paint', size: 'l', testid: 'home-camera', onTap: pick('camera') });
  const library = button({ text: t('home.library'), icon: 'photo', kind: 'glass', size: 'l', testid: 'home-library', onTap: pick('library') });
  const samples = ctx.intake.SAMPLES.map(({ id, title }) => ({
    id, ...sampleCard({ title, testid: `sample-${id}`, onTap: unlessBlocked((event) => { markTaken(event.currentTarget); ctx.navigate(`#/new?sample=${id}`); }) }),
  }));
  const lead = h('p', { class: 'home-lead', testid: 'home-lead', hidden: true }, t('home.lead'));
  // Its room is kept from the first moment, so that nothing moves under a finger when the list comes.
  const resume = h('div', { class: 'home-resume', hidden: !settings.get('lastPainting') });

  // ---- the notice slot

  const unsaved = unsavedNotice({
    ctx,
    testid: 'home-unsaved',
    onRoom: tidy,
    canMakeRoom: () => Boolean(metas) && metas.some((meta) => meta.id !== saver.failed[0]),
    lost: () => Boolean(error),
  });
  const other = h('div', { class: 'home-other' });
  let otherShown = null;

  // ---- the wall

  const tabNote = h('button', { type: 'button', class: 'home-tab-note', testid: 'home-tab-note', hidden: true, onclick: askForTip },
    icon('info'), h('span', null, t('home.tabNote')));
  const gallery = h('div', { class: 'home-gallery scroll', role: 'list', testid: 'home-gallery', label: t('home.gallery'), hidden: true });
  const instead = h('div', { class: 'home-instead', hidden: true });
  let insteadShown = null;

  const el = h('div', { class: 'screen screen-home', role: 'region', testid: 'screen-home', label: t('app.name'), data: { state: 'loading' } },
    h('header', { class: 'home-bar' }, name, isTestCopy() && testCopyNotice(),
      iconButton({ icon: 'settings', label: t('home.settings'), glass: true, testid: 'home-settings', onTap: showSettings })),
    h('div', { class: 'home-start' },
      h('div', { class: 'home-begin' },
        h('h1', { testid: 'home-title' }, t('home.title')), lead, resume,
        h('div', { class: 'home-photo' }, camera, library),
        h('p', { class: 'home-privacy', testid: 'home-privacy' }, icon('lock'), h('span', null, t('home.privacy')))),
      h('section', { class: 'home-ours' },
        h('h2', { testid: 'home-samples-title' }, t('home.samples')),
        h('div', { class: 'home-samples' }, samples.map((sample) => sample.el)))),
    h('div', { class: 'home-slot' }, unsaved.el, other),
    h('section', { class: 'home-wall' },
      h('div', { class: 'home-wall-head' }, h('h2', { testid: 'home-gallery-title' }, t('home.gallery')), tabNote),
      gallery, instead));
  root.append(el);

  const ghostTimer = setTimeout(() => { if (stateNow() === 'loading') fillInstead('ghosts', ghosts); }, GHOSTS_AFTER_MS);

  // ---- facts

  /** The store has not answered yet. The shell calls `show()` when it has (ui/shell/gate.js). */
  const isOpening = () => !ctx.store && !ctx.storeError;
  const isBlocked = () => Boolean(error) && (error.code === 'unavailable' || error.code === 'lost');
  const stateNow = () => (error ? 'error' : !metas ? 'loading' : metas.length > 0 ? 'ready' : 'empty');
  const find = (id) => metas && metas.find((one) => one.id === id);
  const shown = (meta) => shownPainting({ ...meta, ...landed.get(meta.id), ...names.get(meta.id) }, saver.pending(meta.id));
  const isNewest = (id) => held.has(id) || landed.has(id);

  /** @returns {Promise<void>} when the newest list there is has been shown */
  function loadList() {
    if (isOpening()) return latest;
    reading = true;
    latest = readList(++calls);
    return latest;
  }

  async function readList(call) {
    const before = [...landed.keys()];
    let list = null;
    let failure = null;
    try {
      if (!ctx.store) throw ctx.storeError || Object.assign(new Error('The store is not open'), { code: 'unavailable' });
      list = await ctx.store.list();
    } catch (reason) {
      failure = reason || {};
    }
    if (gone.aborted) return undefined;
    if (call !== calls) return latest; // asked before the last change: what it says may be old
    reading = false;
    error = failure;
    metas = list;
    if (list) for (const id of before) landed.delete(id);
    render();
    if (list) loadUsage();
    if (ctx.store) readSlot(); // also when only the list cannot be read
    return undefined;
  }

  async function loadUsage() {
    usage = await Promise.resolve().then(() => ctx.store.usage()).catch(() => null);
    render();
  }

  /**
   * The photo that waited when the app was closed (8.1). Its failure is nobody's business but ours.
   * @returns {Promise<boolean>} whether it is known by now what lies in the slot
   */
  async function readSlot() {
    if (ctx.draft.get()) slotRead = true; // a newer photo has taken the slot already
    if (slotRead) return true;
    const kept = await Promise.resolve().then(() => ctx.store.loadDraft())
      .catch((reason) => { console.warn('The draft slot did not answer', reason); return undefined; });
    if (kept === undefined || gone.aborted || slotRead) return slotRead;
    slotRead = true;
    if (kept && !ctx.draft.get()) {
      ctx.draft.set({ kind: 'photo', blob: kept.blob, title: kept.name || format.date(kept.takenAt), source: 'library', frame: null, focus: null });
    }
    render();
    return true;
  }

  /** The saver stored something, failed, or let go. */
  function onSaver() {
    let stored = false;
    for (const [id, fields] of held) {
      if (saver.pending(id)) continue;
      stored = true;
      landed.set(id, { ...landed.get(id), ...fields });
    }
    render();
    // A list on its way may have been read before the save went through.
    if (stored || reading) loadList();
  }

  // ---- drawing

  function render() {
    if (gone.aborted) return;
    held = new Map((metas || []).map((meta) => [meta.id, saver.pending(meta.id)]).filter(([, state]) => state).map(([id, state]) => [id, state.fields]));
    const state = stateNow();
    const blocked = isBlocked();
    for (const start of starts()) setUnavailable(start, blocked);
    lead.hidden = state !== 'empty';
    renderResume(state);
    unsaved.refresh();
    renderOther();
    renderWall(state);
    el.dataset.state = state;
    if (settingsSheet) settingsSheet.refresh();
    if (tidyWanted && state === 'ready') tidy();
  }

  /** "Continue": the unfinished painting that was open last. */
  function renderResume(state) {
    if (state === 'loading') return;
    const meta = find(settings.get('lastPainting'));
    const painting = meta && shown(meta);
    const there = Boolean(painting) && !painting.complete;
    resume.hidden = !there;
    dressCamera();
    if (!there) { resume.replaceChildren(); resume.dataset.sign = ''; return; }
    const { sign, url } = tileFor(painting);
    if (resume.dataset.sign === sign) return;
    resume.dataset.sign = sign;
    swap(resume, h('button', {
      type: 'button', class: 'btn btn-paint home-continue', testid: 'home-continue', onclick: () => open(painting.id),
      label: t('home.continueAria', { title: painting.title, left: painting.left }),
    }, art({ url }), h('span', { class: 'home-continue-text' },
      h('b', null, t('home.continue')), h('span', null, painting.title), h('small', null, statusOf(painting))), icon('arrow')));
  }

  /** There is one glossy button: Continue, or else Take photo. */
  function dressCamera() {
    for (const [look, on] of [['btn-paint', resume.hidden], ['glass', !resume.hidden]]) camera.classList.toggle(look, on);
  }

  function renderOther() {
    const draft = ctx.draft.get();
    const paintings = metas ? metas.map(shown) : [];
    const own = inSafariTab() && !isTestCopy();
    const which = pickNotice({
      unsaved: unsaved.shown, tipAsked, draft: Boolean(draft), count: metas && paintings.length,
      tipDue: own && Boolean(metas) && tipIsDue({ paintings, closed: settings.get('installTip', 0) }),
      low: isNearlyFull(usage), update: ctx.update.ready || updating,
    });
    tabNote.hidden = !own || paintings.length === 0;
    unsaved.el.classList.toggle('is-waiting', which !== 'unsaved'); // only the tip, when asked for, goes before it
    const blocked = isBlocked();
    const sign = [which, which === 'draft' && [blobId(draft.blob), blocked], which === 'tip' && paintings.length > 0, which === 'update' && updating].join();
    if (sign === otherShown) return;
    otherShown = sign;
    const make = {
      draft: () => draftNotice(draft, blocked),
      tip: () => installTip({ hasPaintings: paintings.length > 0, onClose: closeTip }),
      low: () => notice({ text: t('common.storageLow'), testid: 'home-storage-low', onTap: tidy }),
      update: updateNotice,
    }[which];
    swap(other, ...(make ? [make()] : []));
  }

  function draftNotice(draft, blocked) {
    const picture = art();
    smallPicture(draft.blob).then((blob) => { if (!gone.aborted) picture.style.backgroundImage = `url("${urlOf(blob)}")`; },
      (reason) => console.warn('The waiting photo has no small picture', reason)); // blank paper stands in
    const box = notice({
      text: t('home.draft'), picture, testid: 'home-draft', onTap: unlessBlocked(() => ctx.navigate('#/new')),
      actions: [iconButton({ icon: 'close', label: t('home.draftDrop'), testid: 'home-draft-drop', onTap: dropDraft })],
    });
    setUnavailable(box.firstElementChild, blocked);
    return box;
  }

  function updateNotice() {
    const box = notice({ text: t(updating ? 'update.busy' : 'update.text'), icon: 'retry', testid: 'update-ready', onTap: update });
    setUnavailable(box.firstElementChild, updating);
    return box;
  }

  function renderWall(state) {
    const ids = new Set((metas || []).map((meta) => meta.id));
    for (const [id, kept] of tiles) if (!ids.has(id)) { letGo(kept.url); tiles.delete(id); }
    gallery.hidden = state !== 'ready';
    if (state === 'ready') {
      const wanted = wallOrder(metas, isNewest, settings.get('lastPainting')).map((meta) => tileFor(shown(meta)).parts.el);
      if (wanted.length !== gallery.children.length || wanted.some((one, i) => gallery.children[i] !== one)) swap(gallery, ...wanted);
      fillInstead(null);
    } else if (state === 'empty') {
      gallery.replaceChildren();
      fillInstead('empty', () => emptyPanel({ title: t('home.empty.title'), body: t('home.empty.body'), testid: 'home-empty' }));
    } else if (state === 'error') {
      gallery.replaceChildren();
      // The advice stands in one place only (1.3): next to "Not saved" this panel gives none.
      const lines = unsaved.shown ? [] : storeWords(t, error);
      fillInstead(`error ${error.code} ${lines.length}`, () => errorPanel({
        title: t('home.error.title'), testid: 'home-gallery-error', code: error.code,
        body: lines.length > 0 ? lines.map((line) => h('span', { class: 'notice-line' }, line)) : null,
        actions: [button({ text: t('common.retry'), icon: 'retry', testid: 'home-gallery-retry', onTap: tryAgain })],
      }));
    }
  }

  function fillInstead(what, make) {
    if (what === insteadShown) return;
    insteadShown = what;
    swap(instead, ...(what ? [make()] : []));
    instead.hidden = !what;
  }

  const ghosts = () => h('div', { class: 'home-ghosts', role: 'status', testid: 'home-gallery-loading', label: t('home.loading') },
    [0, 1, 2, 3].map(() => h('span', { class: 'ghost-block' })));

  const statusOf = ({ level, left, complete, unsaved: failed }) => t(
    failed ? 'card.statusUnsaved' : complete ? 'card.statusDone' : 'card.status', { level: ctx.config.levelById(level).name, left });

  /** The tile of a painting, built anew only when something on it has changed. */
  function tileFor(painting) {
    const { id, title, thumb, filledCount, regionCount, complete, left, unsaved: failed } = painting;
    const old = tiles.get(id);
    // The store unpacks a new Blob each time, so the same picture is known by its size and time.
    const picture = thumb ? `${thumb.size} ${isNewest(id) ? blobId(thumb) : painting.updatedAt}` : '';
    const sign = JSON.stringify([title, filledCount, complete, failed, picture]);
    if (old && old.sign === sign) return old;
    const url = old && old.picture === picture ? old.url : thumb ? urlOf(thumb) : null;
    if (old && old.url !== url) letGo(old.url);
    const level = ctx.config.levelById(painting.level).name;
    const parts = tile({
      id, title, complete, url, status: statusOf(painting), unsaved: failed, filled: filledCount, total: regionCount,
      color: `var(--${painting.level})`,
      label: complete ? t('card.ariaDone', { title, level })
        : t('card.aria', { title, level, percent: format.percent(filledCount, regionCount), left }),
      onOpen: () => open(id),
      onMore: () => showMenu(id),
    });
    parts.el.setAttribute('role', 'listitem');
    onLongPress(parts.card, () => showMenu(id));
    const made = { sign, parts, url, picture };
    tiles.set(id, made);
    return made;
  }

  // ---- what the buttons do

  const starts = () => [camera, library, ...samples.map((sample) => sample.el)];

  /** The next screen waits for the store, so what was tapped shows that it was taken. The last tap counts. */
  function markTaken(el) {
    if (!isOpening()) return;
    for (const start of starts()) start.removeAttribute('aria-busy');
    el.setAttribute('aria-busy', 'true');
  }

  function open(id) {
    const meta = find(id);
    if (meta) ctx.navigate(`#/${shown(meta).complete ? 'done' : 'paint'}/${encodeURIComponent(id)}`);
  }

  async function tryAgain(event) {
    const retry = event.currentTarget;
    if (retry.getAttribute('aria-disabled') === 'true') return;
    setUnavailable(retry, true);
    try {
      await ctx.reopenStore();
      saver.retry();
    } catch (reason) {
      if (!gone.aborted) error = reason;
    }
    if (!gone.aborted && ctx.store) await loadList();
    setUnavailable(retry, false);
    render();
    if (error && !gone.aborted) ctx.toast(storeWords(t, error)[0], { kind: 'error' });
  }

  function dropDraft() {
    const asked = ctx.draft.get().blob;
    ctx.confirm({ title: t('dropPhoto.title'), body: t('dropPhoto.body'), ok: t('dropPhoto.ok'), cancel: t('dropPhoto.cancel'), danger: true })
      .then((yes) => {
        const draft = ctx.draft.get();
        // Another photo may have come in while the question stood: nobody was asked about that one.
        if (!yes || !draft || draft.blob !== asked) return;
        ctx.draft.clear();
        if (ctx.store) ctx.store.clearDraft().catch((reason) => console.warn('The draft slot was not emptied', reason));
        render();
      });
  }

  function askForTip() { tipAsked = true; render(); }

  function closeTip() {
    tipAsked = false;
    // Put away after a finished painting, it has had both its turns.
    const finished = (metas || []).some((meta) => shown(meta).complete);
    settings.set('installTip', finished ? TIP_CLOSINGS : Math.min(TIP_CLOSINGS, settings.get('installTip', 0) + 1));
    render();
  }

  function update() {
    if (updating) return;
    updating = true;
    render();
    ctx.update.apply().catch((reason) => {
      console.warn('The new version did not open', reason);
      if (gone.aborted) return;
      updating = false;
      ctx.toast(t('update.failed'), { kind: 'error' });
      render();
    });
  }

  /** Point out the menus of the cards: that is where a painting is deleted. */
  function tidy() {
    tidyWanted = false;
    if (stateNow() !== 'ready') return;
    clearTimeout(tidyTimer);
    gallery.scrollTo({ top: 0, behavior: reducedMotion() ? 'auto' : 'smooth' });
    gallery.dataset.tidy = 'true';
    tidyTimer = setTimeout(() => { delete gallery.dataset.tidy; }, TIDY_MS);
  }

  function showSettings() {
    settingsSheet = openSettings(ctx, {
      count: () => (metas ? metas.length : null),
      nearlyFull: () => isNearlyFull(usage) && Boolean(metas) && metas.length > 0,
      onTidy: tidy,
      onInstall: askForTip,
      beforeDeleteAll: readSlot, // a photo still waiting in the slot alone would go with it
      onDeleted() { metas = []; landed.clear(); if (!gone.aborted) { render(); loadList(); } },
      onDeleteFailed: () => { if (!gone.aborted) loadList(); },
      onClose: () => { settingsSheet = null; },
    });
  }

  function showMenu(id) {
    const meta = find(id);
    if (!meta) return;
    const { title, complete } = shown(meta);
    openCardMenu(ctx, {
      title, complete, anchor: tiles.get(id).parts.more,
      onOpen: () => open(id),
      onRename: () => openRename(ctx, { title, onSave: (name) => rename(id, name), onClose: () => focusMenuOf(id) }),
      onAgain: () => ctx.navigate(`#/new?from=${encodeURIComponent(id)}`),
      onDelete: () => remove(meta, title),
    });
  }

  async function rename(id, title) {
    const wish = { title };
    names.set(id, wish); // at once; the store follows
    render();
    let failure = null;
    try {
      await ctx.store.rename(id, title);
    } catch (reason) {
      failure = reason || {};
    }
    if (gone.aborted) return;
    const meta = find(id);
    if (meta && !failure) meta.title = title;
    if (names.get(id) === wish) names.delete(id); // a later name may be on its way
    render();
    if (failure) ctx.toast(storeWords(t, failure)[0], { kind: 'error' });
    else if (reading) loadList(); // that list may have been read before the new name was there
  }

  async function remove(meta, title) {
    const yes = await ctx.confirm({
      title: t('delete.title', { title }), body: t('delete.body'), ok: t('delete.ok'), cancel: t('delete.cancel'), danger: true });
    if (!yes) { if (!gone.aborted) focusMenuOf(meta.id); return; }
    try {
      await ctx.store.remove(meta.id);
    } catch (reason) {
      if (!gone.aborted) ctx.toast(storeWords(t, reason)[0], { kind: 'error' });
      return;
    }
    // Also after Home was left: whatever pointed at the painting must go with it.
    if (settings.get('lastPainting') === meta.id) settings.set('lastPainting', undefined);
    held.delete(meta.id);
    landed.delete(meta.id);
    if (metas) metas = metas.filter((one) => one.id !== meta.id);
    saver.drop(meta.id);
    if (gone.aborted) return;
    ctx.toast(t('delete.done'));
    render();
    loadList(); // and a list that is still on its way, which may hold it, no longer counts
  }

  function focusMenuOf(id) {
    const kept = tiles.get(id);
    if (kept && !gone.aborted) kept.parts.more.focus({ preventScroll: true });
  }

  /** The name plays: each letter is a drop of paint. */
  function playLetter(event) {
    const middle = (letter) => { const box = letter.getBoundingClientRect(); return box.left + box.width / 2; };
    const far = (letter) => Math.abs(middle(letter) - event.clientX);
    const [letter] = [...name.querySelectorAll('[data-letter]')].sort((a, b) => far(a) - far(b));
    if (!letter) return;
    ctx.sound.unlock();
    ctx.sound.play('pop', { streak: Number(letter.dataset.letter) });
    letter.classList.remove('is-played');
    letter.getBoundingClientRect(); // starts the bounce again
    letter.classList.add('is-played');
    setTimeout(() => letter.classList.remove('is-played'), LETTER_MS);
    const drop = letter.querySelector('circle');
    const color = getComputedStyle(drop || name)[drop ? 'fill' : 'color'];
    ctx.confetti.burst(middle(letter), letter.getBoundingClientRect().top, { colors: [color], count: 14, power: 0.6 });
  }

  // ---- start

  dressCamera();
  render();
  loadList();
  showSamples();

  async function showSamples() {
    for (const { id, setPicture } of samples) { // one canvas at a time
      if (gone.aborted) return;
      try {
        const blob = await ctx.intake.sampleThumb(id);
        if (!gone.aborted) setPicture(urlOf(blob));
      } catch (reason) {
        console.warn(`The sample ${id} did not draw`, reason); // blank paper with its title stays
      }
    }
  }

  /** The waiting photo, small. A failure (no memory just now) must not stick. */
  function smallPicture(blob) {
    if (!draftPictures.has(blob)) draftPictures.set(blob, ctx.intake.thumbFrom(blob, DRAFT_THUMB_PX));
    draftPictures.get(blob).catch(() => draftPictures.delete(blob));
    return draftPictures.get(blob);
  }

  const stops = [saver.onChange(onSaver), ctx.update.onChange(render), ctx.draft.onChange(render)];

  return {
    unmount() {
      clearTimeout(ghostTimer);
      clearTimeout(tidyTimer);
      for (const stop of stops) stop();
      unsaved.destroy();
      for (const url of [...urls]) letGo(url);
    },
    show() { loadList(); },
  };
}

/** Remembered by photo, so that coming back to Home does not open a large file again. */
const draftPictures = new WeakMap();

const blobIds = new WeakMap();
let blobCount = 0;
/** A number for a Blob, the same as long as it is the same object. */
function blobId(blob) {
  if (!blobIds.has(blob)) blobIds.set(blob, ++blobCount);
  return blobIds.get(blob);
}

/** Replace what is in `host`. Focus and scrolling stay where they were, if what had them is still there. */
function swap(host, ...children) {
  const active = host.contains(document.activeElement) ? document.activeElement.dataset.testid : null;
  const { scrollTop } = host;
  host.replaceChildren(...children);
  if (scrollTop) host.scrollTop = scrollTop;
  if (active) { const same = host.querySelector(`[data-testid="${CSS.escape(active)}"]`); if (same) same.focus({ preventScroll: true }); }
}
