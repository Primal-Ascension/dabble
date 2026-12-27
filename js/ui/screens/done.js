/**
 * Done (screens.md 5): the finished painting on the wall. It is enjoyed (replay, compare), kept (save
 * or share) and followed by another.
 * Coming from Paint, the painting is in the navigation state and nothing here waits for the store.
 * Otherwise it is loaded, with the newest state of `ctx.saver` laid over it.
 */
import { deltaE, srgb8ToOklab } from '../../core/color.js';
import { colorCss, deserializePuzzle } from '../../core/puzzle.js';
import { createReplay, renderPicture, renderThumb } from '../../paint/export.js';
import { createGame } from '../../paint/game.js';
import { button, errorPanel, iconButton, paintLine, setUnavailable, sheetHead } from '../components.js';
import { h, reducedMotion, setStyle } from '../dom.js';
import { errorKeys } from '../error-words.js';
import { take } from '../handoff.js';
import { icon } from '../icons.js';
import { paintMix, setLight } from '../paint-look.js';
import { unsavedNotice } from '../unsaved.js';

const CONFETTI_MS = 4000;
const CONFETTI_COLORS = 8;
const REPLAY_AFTER_MS = 2500; // the painting paints itself again this long after the confetti began to fall
const POP_GAP_MS = 100;
const TAP_MS = 250; // letting go sooner than this was a tap: the painter is told to keep holding
const SHARE_AGAIN_MS = 1000; // a second tap sooner is a slip of the finger, not a share sheet that got stuck
const STAGES = 10;
const FADE_MS = 180;
const SMALL_SIDE = 1024;
const GLOW_COLOR = 2.2;
const GLOW_MAX = 150; // brighter than this, a snowy picture would drown the words on the wall

// ---- Facts about a painting: pure ------------------------------------------------------------

/** @returns {Object|null} the level after `id` in `levels`; null after the last one */
export function nextLevel(levels, id) {
  const at = levels.findIndex((level) => level.id === id);
  return (at >= 0 && levels[at + 1]) || null;
}

/** @returns {Float64Array} how many pixels of the picture each colour covers */
export function colorAreas({ colorCount, regionCount, regionColor, regionArea }) {
  const areas = new Float64Array(colorCount);
  for (let id = 0; id < regionCount; id++) areas[regionColor[id]] += regionArea[id];
  return areas;
}

/** @returns {number[]} palette indexes, vivid paints that cover a good part first; the first one lights the room */
export function boldColors(puzzle) {
  const areas = colorAreas(puzzle);
  const total = areas.reduce((sum, area) => sum + area, 0) || 1;
  const lab = [0, 0, 0];
  const score = [...areas].map((area, k) => {
    srgb8ToOklab(...puzzle.palette.subarray(k * 3, k * 3 + 3), lab);
    const vivid = deltaE(0, lab[1], lab[2], 0, 0, 0);
    // A dark paint would not light anything, and white is no colour.
    const bright = Math.max(0.15, 1 - Math.abs(lab[0] - 0.72) * 2.6);
    return (area / total) ** 0.35 * vivid * bright;
  });
  return [...areas.keys()].filter((k) => areas[k] > 0).sort((a, b) => score[b] - score[a]);
}

/** @returns {string[]} what the picture throws on the wall: the paint of its six parts as "r, g, b", row by row */
export function wallGlow({ width, height, regionCount, regionColor, regionArea, palette, labelX, labelY }) {
  const sums = Array.from({ length: 6 }, () => [0, 0, 0, 1e-9]);
  for (let id = 0; id < regionCount; id++) {
    const sum = sums[(labelY[id] * 2 < height ? 0 : 3) + Math.min(2, Math.floor((labelX[id] * 3) / width))];
    for (let i = 0; i < 3; i++) sum[i] += palette[regionColor[id] * 3 + i] * regionArea[id];
    sum[3] += regionArea[id];
  }
  return sums.map(([r, g, b, area]) => {
    // Many paints together give a gray. The wall shows which way it leans.
    const gray = (r * 0.3 + g * 0.59 + b * 0.11) / area;
    const leaning = [r, g, b].map((v) => Math.max(0, gray + (v / area - gray) * GLOW_COLOR));
    const dim = Math.min(1, GLOW_MAX / Math.max(...leaning, 1));
    return leaning.map((v) => Math.round(v * dim)).join(', ');
  });
}

/** @returns {{width: number, height: number}} the largest box of this shape in a room; whole px, at least 1 */
export function fitBox(roomWidth, roomHeight, ratio) {
  const width = Math.max(1, Math.min(roomWidth, roomHeight * ratio));
  return { width: Math.floor(width), height: Math.max(1, Math.round(Math.floor(width) / ratio)) };
}

/** @returns {string} the painting's title as a file name; a slash would be read as a folder */
export function fileName(title, fallback) {
  const name = String(title || '').replace(/[/\\:\u0000-\u001f]+/g, '-').trim();
  return `${name || fallback}.png`;
}

/**
 * What the saved progress still tells about a finished painting.
 * @param {{game?: Object}|null} progress as it came out of the store
 * @returns {{order: Uint32Array, clean: boolean, elapsedMs: number|null}} `clean`: surely no wrong tap
 */
export function readProgress(puzzle, progress) {
  const nothing = { order: new Uint32Array(0), clean: false, elapsedMs: null };
  if (!progress || !progress.game) return nothing;
  const { restoreNote: note, wrongTaps, elapsedMs, getOrder } = createGame(puzzle, progress.game);
  if (note.startsWith('reset')) return nothing;
  const known = (name) => !note.includes(name);
  return { order: getOrder(), clean: known('wrongTaps') && wrongTaps === 0, elapsedMs: known('elapsedMs') ? elapsedMs : null };
}

// ---- Drawing ---------------------------------------------------------------------------------

/** createReplay for people who asked for less motion: ten still pictures. They wait while the page is away. */
function createStages(canvas, puzzle, order, { ms, onPiece, onEnd, signal }) {
  const paper = canvas.getContext('2d');
  if (!paper) throw new Error('No canvas for the replay');
  let painted = 0;
  let timer = 0;
  let dead = false;
  let goOn = () => {};

  async function draw() {
    const filled = new Uint8Array(puzzle.regionCount);
    for (let i = 0; i < painted; i++) filled[order[i]] = 1;
    const picture = await renderPicture(puzzle, { filled, longSide: Math.max(canvas.width, canvas.height), signal });
    if (!dead) paper.drawImage(picture, 0, 0, canvas.width, canvas.height);
    release(picture);
  }

  async function play() {
    for (let stage = 1; stage <= STAGES; stage++) {
      const from = performance.now();
      painted = Math.round((order.length * stage) / STAGES);
      await draw();
      if (dead) return;
      onPiece();
      await new Promise((done) => { timer = setTimeout(done, ms / STAGES - (performance.now() - from)); });
      if (document.hidden) await new Promise((done) => { goOn = done; }); // nobody is looking
    }
    onEnd();
  }

  const failed = (error) => { if (error.name !== 'AbortError') console.error('The replay stopped', error); if (!dead) onEnd(); };
  return {
    play() { play().catch(failed); },
    redraw() { draw().catch(failed); if (!document.hidden) goOn(); },
    destroy() { dead = true; clearTimeout(timer); },
  };
}

/** Safari is slow to collect a canvas, so its memory is given back at once. */
function release(canvas) {
  canvas.remove();
  canvas.width = canvas.height = 0;
}

/** @returns {Promise<Blob>} PNG @throws when there was no memory for the picture */
async function packPng(canvas) {
  // Out of memory, Safari hands over a canvas on which nothing arrives. Nobody should keep that.
  const middle = canvas.getContext('2d').getImageData(canvas.width >> 1, canvas.height >> 1, 1, 1);
  if (middle.data[3] === 0) throw new Error('The picture came out empty');
  const blob = await new Promise((done) => { canvas.toBlob(done, 'image/png'); });
  if (!blob) throw new Error('The picture could not be packed');
  return blob;
}

// ---- The screen ------------------------------------------------------------------------------

/** SPEC 8.6. `route.state` is null, or from Paint: {first: true, painting: {id, meta, puzzle, photo, snapshot}}. */
export function mount(root, ctx, route) {
  const { t } = ctx;
  const { id } = route.params;
  const given = route.state && route.state.painting;
  const left = route.signal;
  let meta = null; // with the newest numbers, also those the store does not have yet
  let puzzle = null;
  let order = new Uint32Array(0);
  let ratio = 4 / 3;

  // ---- Parts ----

  // Pictures here must not be picked up by a finger that holds them.
  const picture = h('img', { class: 'done-layer', testid: 'done-picture', draggable: 'false' });
  const photo = h('img', { class: 'done-layer', testid: 'done-photo', alt: t('done.photoAlt'), draggable: 'false', hidden: true });
  const paper = h('div', { class: 'done-paper' }, picture, photo);
  const strip = paintLine({ share: 1, large: true });
  strip.el.dataset.testid = 'done-strip';
  strip.el.ariaHidden = 'true';
  const fact = h('p', { testid: 'done-fact' });
  const mix = h('div', { class: 'done-mix' }, strip.el, fact);
  const hang = h('div', { class: 'done-hang' }, h('div', { class: 'framed done-frame' }, paper), mix);
  const wall = h('div', { class: 'done-wall' }, hang);

  const name = h('p', { testid: 'done-name' });
  const head = h('div', { class: 'done-head' }, h('h1', { testid: 'done-title' }, t('done.title')), name);
  // One text for VoiceOver, "150 pieces", drawn as a figure over its name.
  const facts = ['pieces', 'colours', 'time'].map((key) => h('p', { class: 'done-stat', testid: `done-stat-${key}` },
    h('b', { class: 'num' }), ' ', h('span', null, t(`done.${key}`))));
  const [pieces, colours, time] = facts.map((one) => one.firstChild);
  const stats = h('div', { class: 'done-stats', role: 'group', label: t('done.statsAria'), testid: 'done-stats' }, facts);

  const save = button({ text: '', kind: 'paint', size: 'l', block: true, testid: 'done-save', onTap: onSave });
  const saveHelp = h('p', { class: 'done-save-help', testid: 'done-save-help', hidden: true }, t('done.saveHelp'));
  const replayButton = button({ text: '', kind: 'glass', testid: 'done-replay', onTap: () => (replay ? endReplay() : startReplay()) });
  const compareButton = button({ text: t('done.compare'), icon: 'compare', kind: 'glass', testid: 'done-compare' });
  compareButton.setAttribute('aria-pressed', 'false');
  const again = button({ text: '', icon: 'arrow', kind: 'glass', testid: 'done-again', onTap: onAgain });
  const toHome = button({ text: t('common.toPaintings'), icon: 'grid', kind: 'quiet', testid: 'done-home', onTap: goHome });
  const pair = h('div', { class: 'done-pair' });
  const actions = h('div', { class: 'done-actions' }, save, saveHelp, pair, h('div', { class: 'done-next' }, again, toHome));

  const makeRoom = () => ctx.navigate('#/', { state: { tidy: true } });
  const unsaved = unsavedNotice({ ctx, testid: 'done-unsaved', id, strip: true, onRoom: makeRoom });
  const glow = h('div', { class: 'done-glow', 'aria-hidden': true });
  const el = h('div', { class: 'screen screen-done', testid: 'screen-done', label: t('done.title'), data: { state: 'loading', blank: true } },
    glow,
    iconButton({ icon: 'back', label: t('common.back'), glass: true, testid: 'done-back', onTap: () => ctx.back() }),
    unsaved.el, wall, head, stats, actions);

  const setState = (state) => { el.dataset.state = state; };

  function goHome() { ctx.navigate('#/'); }
  function onAgain() {
    const next = nextLevel(ctx.config.LEVELS, meta.level);
    ctx.navigate(`#/new?from=${encodeURIComponent(id)}${next ? `&level=${next.id}` : ''}`);
  }

  /** Hang the picture as large as the wall allows, with the strip of colours just as wide under it. */
  function fit() {
    // The line under the strip may break when the picture gets narrower, so the second round counts.
    for (let round = 0; round < 2; round++) {
      const mat = hang.offsetWidth - paper.offsetWidth;
      const { width, height } = fitBox(wall.clientWidth - mat, wall.clientHeight - mat - mix.offsetHeight, ratio);
      setStyle(hang, { width: `${width + mat}px` });
      setStyle(paper, { height: `${height}px` });
    }
  }

  // ---- What is known, shown ----
  const urls = []; // given back when the screen is left
  const urlOf = (blob) => urls[urls.push(URL.createObjectURL(blob)) - 1];

  /** Everything that can be said before the pieces are there. */
  function showMeta() {
    const level = ctx.config.LEVELS.find((one) => one.id === meta.level);
    const next = nextLevel(ctx.config.LEVELS, meta.level);
    name.textContent = t('done.name', { title: meta.title, level: level ? level.name : meta.level });
    picture.alt = t('done.pictureAlt', { title: meta.title });
    pieces.textContent = ctx.format.count(meta.regionCount);
    colours.textContent = ctx.format.count(meta.colorCount);
    showTime(meta.elapsedMs);
    again.replaceChildren(icon('arrow'), next ? t('done.next', { level: next.name }) : t('done.again'));
    if (meta.width > 0 && meta.height > 0) ratio = meta.width / meta.height;
    delete el.dataset.blank;
    fit();
  }

  const showTime = (ms) => { time.textContent = ctx.format.duration(ms || 0); };

  /** @param {Object} past as from readProgress @param {Blob|null} photoBlob */
  function showPuzzle(past, photoBlob) {
    order = past.order;
    ratio = puzzle.width / puzzle.height;
    const bold = boldColors(puzzle);
    setLight(el, [...puzzle.palette.subarray(bold[0] * 3, bold[0] * 3 + 3)]);
    wallGlow(puzzle).forEach((rgb, i) => glow.style.setProperty(`--g${i + 1}`, rgb));
    strip.set(1, paintMix(Array.from({ length: puzzle.colorCount }, (_, k) => colorCss(puzzle, k)), colorAreas(puzzle)));
    if (past.elapsedMs !== null) showTime(past.elapsedMs);
    fact.textContent = t(past.clean ? 'done.factClean' : 'done.strip');
    showReplayButton();
    if (order.length > 0) pair.append(replayButton);
    if (photoBlob) {
      pair.append(compareButton);
      photo.onerror = () => { endCompare(); compareButton.remove(); photo.removeAttribute('src'); };
      photo.src = urlOf(photoBlob);
    }
    if (window.__dabble) window.__dabble.puzzle = puzzle;
    fit();
    setState('ready');
    makeFile();
    if (route.state && route.state.first) celebrate(bold);
  }

  /** @param {string[]} words one or two lines @param {string} code @param {((retry: HTMLElement) => void)|null} [again] */
  function showError([first, second], code, again = null) {
    const panel = errorPanel({
      title: first, body: second, testid: 'done-error', code,
      actions: [again && button({ text: t('common.retry'), kind: 'paint', testid: 'done-error-retry', onTap: (event) => again(event.currentTarget) }),
        button({ text: t('common.toPaintings'), testid: 'done-error-home', onTap: goHome })].filter(Boolean),
    });
    actions.replaceWith(panel);
    // The colours of the strip come from the pieces. Without `meta` there is nothing at all to show.
    for (const part of meta ? [mix] : [wall, head, stats]) part.remove();
    panel.classList.toggle('is-alone', !meta);
    if (meta) fit();
    setState('error');
  }

  // ---- The picture to keep ----

  let file = null;
  let fileUrl = null;
  let drying = false;
  let sharedAt = -Infinity;

  /** The finished picture, as Paint left it for this screen. It hangs until the picture to keep is there. */
  let early = take(id);
  if (early) {
    const { source, width, height } = early;
    const canvas = source instanceof HTMLCanvasElement ? source : h('canvas', { width, height });
    if (canvas !== source) canvas.getContext('2d')?.drawImage(source, 0, 0);
    canvas.className = 'done-layer done-early';
    paper.prepend(canvas);
  }

  function dropEarly() {
    if (early) { release(paper.querySelector('.done-early')); early.release(); }
    early = null;
  }

  function showSave() {
    setUnavailable(save, drying);
    save.replaceChildren(icon('share'), t(drying ? 'done.saveWait' : 'done.save'));
    saveHelp.hidden = !canShare(file || new File([new Uint8Array(1)], 'a.png', { type: 'image/png' }));
  }

  function canShare(one) {
    try { return Boolean(navigator.canShare && navigator.canShare({ files: [one] })); } catch { return false; }
  }

  /** Made before anybody asks: Safari opens the share sheet only straight after a tap. */
  async function makeFile() {
    if (file || drying) return;
    drying = true;
    showSave();
    let canvas = null;
    try {
      canvas = await renderPicture(puzzle, { longSide: ctx.config.SHARE_LONG_SIDE, signal: left });
      if (left.aborted) return;
      canvas.className = 'done-layer';
      paper.prepend(canvas); // where Paint left nothing, the frame is empty until the file is packed
      const blob = await packPng(canvas);
      if (left.aborted) return;
      file = new File([blob], fileName(meta.title, ctx.config.APP_NAME), { type: 'image/png' });
      fileUrl = urlOf(file);
      await hangPicture(fileUrl);
    } catch (error) {
      if (left.aborted) return;
      console.warn('The finished picture could not be made', error);
      // No thumbnail from the store either: something must hang there.
      const small = picture.hasAttribute('src') ? null : await renderThumb(puzzle, null, SMALL_SIDE).catch(() => null);
      if (small && !left.aborted) await hangPicture(urlOf(small));
    } finally {
      if (canvas) release(canvas);
    }
    if (left.aborted) return;
    drying = false;
    showSave();
    tryReplay();
  }

  /** Swap the picture only when the next one can be drawn at once, so that nothing flickers. */
  async function hangPicture(url) {
    const next = new Image();
    next.src = url;
    await next.decode().catch(() => {});
    if (left.aborted) return;
    picture.src = url;
    await picture.decode().then(dropEarly, () => {}); // if it cannot be shown, the early one stays behind it
  }

  const sayFailed = () => ctx.toast(t('done.saveFailed'), { kind: 'error' });
  function onSave() {
    if (drying) return;
    if (!file) { sayFailed(); makeFile(); return; }
    if (!canShare(file)) { openOverlay(); return; }
    if (performance.now() - sharedAt < SHARE_AGAIN_MS) return;
    sharedAt = performance.now();
    navigator.share({ files: [file] }).then(() => {
      if (!left.aborted) ctx.toast(t('done.shared'));
    }, (error) => {
      if (left.aborted || (error && error.name === 'AbortError')) return;
      console.warn('Sharing failed', error);
      openOverlay();
    }).finally(() => { sharedAt = -Infinity; });
  }

  /** The other way to keep it: press and hold the picture. */
  function openOverlay() {
    const close = iconButton({ icon: 'close', label: t('common.close'), testid: 'save-close', onTap: () => sheet.close() });
    const content = h('div', null,
      sheetHead({ title: t('save.title'), close }),
      h('p', { testid: 'save-help' }, t('save.help')),
      h('img', { class: 'savable', testid: 'save-picture', src: fileUrl, alt: t('done.pictureAlt', { title: meta.title }) }));
    const sheet = ctx.sheet({ label: t('save.title'), content, variant: 'dialog', testid: 'save-overlay' });
    content.closest('[role="dialog"]').classList.add('save-overlay');
  }

  // ---- Replay ----

  let replay = null;
  let replayCanvas = null;
  let waiting = 0; // timer of the replay that starts by itself
  let due = false; // its time has come, but the picture to keep is still being drawn, or the page is away

  function celebrate(bold) {
    ctx.confetti.rain(CONFETTI_MS, { colors: bold.slice(0, CONFETTI_COLORS).map((k) => colorCss(puzzle, k)) });
    if (reducedMotion() || order.length === 0) return;
    waiting = setTimeout(() => { due = true; tryReplay(); }, REPLAY_AFTER_MS);
  }

  function tryReplay() { if (due && !drying && !document.hidden) startReplay(); }

  /** The painter has begun to do something: from here on nothing starts by itself. */
  function stayStill() { clearTimeout(waiting); due = false; }

  function showReplayButton() {
    replayButton.replaceChildren(icon(replay ? 'skip' : 'play'), t(replay ? 'done.replayStop' : 'done.replay'));
  }

  function startReplay() {
    const byItself = due;
    stayStill();
    if (replay || el.dataset.state !== 'ready') return;
    const sharp = Math.min(window.devicePixelRatio || 1, ctx.config.DPR_CAP);
    const canvas = h('canvas', {
      class: 'done-layer done-replay', testid: 'done-replay-canvas', 'aria-hidden': true, data: { sound: 'tap' }, onclick: endReplay,
      width: Math.round(paper.clientWidth * sharp), height: Math.round(paper.clientHeight * sharp),
    });
    let pops = 0;
    let poppedAt = -Infinity;
    try {
      replay = (reducedMotion() ? createStages : createReplay)(canvas, puzzle, order, {
        ms: ctx.config.REPLAY_MS[meta.level] || ctx.config.REPLAY_MS.easy,
        onPiece() {
          const now = performance.now();
          if (now - poppedAt < POP_GAP_MS) return;
          poppedAt = now;
          ctx.sound.play('pop', { streak: pops++ });
        },
        onEnd: endReplay, signal: left,
      });
    } catch (error) {
      console.warn('The replay could not start', error);
      release(canvas);
      if (!byItself) sayFailed();
      return;
    }
    replayCanvas = canvas;
    paper.append(canvas);
    setState('replaying');
    showReplayButton();
    replay.play();
  }

  /** Played to the end, or skipped: under the canvas hangs the finished picture. */
  function endReplay() {
    if (!replay) return;
    replay.destroy();
    replay = null;
    const canvas = replayCanvas;
    canvas.classList.add('is-leaving');
    delete canvas.dataset.testid;
    setTimeout(() => release(canvas), reducedMotion() ? 0 : FADE_MS);
    setState('ready');
    showReplayButton();
  }

  // ---- Compare ----

  let hold = null; // {by, at}: the finger (its pointerId) or 'key' that holds the photo up, and since when

  function startCompare(by) {
    if (hold || !photo.hasAttribute('src')) return false;
    ctx.sound.unlock();
    endReplay();
    if (el.dataset.state !== 'ready') return false;
    hold = { by, at: performance.now() };
    photo.hidden = false;
    compareButton.setAttribute('aria-pressed', 'true');
    setState('comparing');
    return true;
  }

  function endCompare({ letGo = false } = {}) {
    if (!hold) return;
    const tapped = letGo && performance.now() - hold.at < TAP_MS;
    hold = null;
    photo.hidden = true;
    compareButton.setAttribute('aria-pressed', 'false');
    setState('ready');
    if (tapped) ctx.toast(t('paint.peekHelp'));
  }

  const listen = (target, listeners) => {
    for (const [type, listener] of Object.entries(listeners)) target.addEventListener(type, listener);
  };
  const letGoBy = (letGo, by) => (event) => { if (hold && hold.by === (by || event.pointerId)) endCompare({ letGo }); };
  for (const target of [paper, compareButton]) {
    listen(target, {
      pointerdown(event) {
        if (event.button > 0) return;
        stayStill();
        ctx.sound.unlock();
        // During a replay a touch on the picture is on the canvas: its tap jumps to the end.
        if (target === paper && replay) return;
        if (startCompare(event.pointerId)) target.setPointerCapture(event.pointerId);
      },
      pointerup: letGoBy(true),
      pointercancel: letGoBy(false),
      lostpointercapture: letGoBy(false),
      contextmenu: (event) => event.preventDefault(),
    });
  }
  listen(compareButton, {
    keydown(event) {
      if (event.key !== ' ') return;
      event.preventDefault();
      stayStill();
      if (!event.repeat) startCompare('key');
    },
    keyup(event) {
      if (event.key !== ' ') return;
      event.preventDefault();
      letGoBy(true, 'key')(event);
    },
    blur: letGoBy(false, 'key'),
    // Enter, and VoiceOver's double tap, cannot hold anything: say how it is done.
    click(event) { if (event.detail === 0) ctx.toast(t('paint.peekHelp')); },
  });

  // Before the button's own handler, so that a tap on Replay starts it once and not twice.
  el.addEventListener('click', (event) => { if (event.target.closest('button')) stayStill(); }, true);

  // ---- Opening ----

  /** The store opens anew if it has to; then this screen starts afresh, because the panel took parts out of it. */
  async function tryAgain(retry) {
    if (retry.getAttribute('aria-disabled') === 'true') return;
    setUnavailable(retry, true); // a silent store takes 15 s to give up
    await ctx.reopenStore().catch(() => {}); // the fresh screen says what is wrong
    if (!left.aborted) ctx.navigate(`#/done/${encodeURIComponent(id)}`, { replace: true });
  }

  async function load() {
    let saved;
    try {
      if (!ctx.store) throw ctx.storeError;
      saved = await ctx.store.load(id);
    } catch (error) {
      if (left.aborted) return;
      console.error('The finished painting could not be loaded', error);
      const { code, keys } = errorKeys('store', error);
      showError(keys.map((key) => t(key)), code, tryAgain);
      return;
    }
    if (left.aborted) return;
    if (!saved) { ctx.toast(t('paint.gone')); goHome(); return; }
    const newest = ctx.saver.pending(id); // its fields are never empty: ctx.saver drops those
    meta = { ...saved.meta, ...(newest && newest.fields) };
    if (!meta.complete) { ctx.navigate(`#/paint/${encodeURIComponent(id)}`, { replace: true }); return; }
    if (meta.thumb) picture.src = urlOf(meta.thumb);
    showMeta();
    await new Promise((done) => { setTimeout(done, 0); }); // the picture and the figures first
    if (left.aborted) return;
    try {
      puzzle = deserializePuzzle(saved.puzzle);
    } catch (error) {
      console.error('The pieces of this painting cannot be read', error);
      showError([t('paint.broken')], 'broken');
      return;
    }
    showPuzzle(readProgress(puzzle, (newest || saved).progress), saved.photo);
  }

  root.append(el);
  showSave();
  const resize = new ResizeObserver(fit);
  resize.observe(wall);

  if (given && given.puzzle) {
    ({ meta, puzzle } = given);
    showMeta();
    const { order: painted = order, wrongTaps, elapsedMs = null } = given.snapshot || {};
    showPuzzle({ order: painted, clean: wrongTaps === 0, elapsedMs }, given.photo);
  } else {
    load();
  }

  return {
    unmount() {
      stayStill();
      resize.disconnect();
      unsaved.destroy();
      if (replay) { replay.destroy(); release(replayCanvas); }
      dropEarly();
      for (const url of urls) URL.revokeObjectURL(url);
    },
    hide() {
      endCompare();
      // Asked for now as well: whichever frame comes first after the pause stops the clock for it.
      if (replay) replay.redraw();
    },
    show() { if (replay) replay.redraw(); tryReplay(); },
  };
}
