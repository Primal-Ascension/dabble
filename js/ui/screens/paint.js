/**
 * Paint (screens.md 4). People spend hours here, so: the picture is the screen, the view moves only when
 * the painter asks, and a touch either paints something right or changes nothing.
 *
 * This file opens a painting, listens to the game and the view, and tells the parts in ./paint/ what to
 * show. The touches themselves are the business of paint/view.js.
 */
import { colorCss, deserializePuzzle } from '../../core/puzzle.js';
import { createGame } from '../../paint/game.js';
import { createPaintView } from '../../paint/view.js';
import { button, errorPanel } from '../components.js';
import { h, reducedMotion } from '../dom.js';
import { errorKeys } from '../error-words.js';
import { paintLook, setLight } from '../paint-look.js';
import { unsavedNotice } from '../unsaved.js';
import { colorToOffer, createFinder, edgesWithPieces } from './paint/finder.js';
import { createHandOver, createKeeper } from './paint/keeper.js';
import { createPalette } from './paint/palette.js';
import { createShelf, liesOn } from './paint/shelf.js';
import { createSpeedLine } from './paint/speed.js';
import { createTopbar } from './paint/topbar.js';
import { createWaiting } from './paint/waiting.js';
import { createWrongBubble } from './paint/wrong.js';

/** The view has to rest this long before another colour is offered. */
const OFFER_AFTER_MS = 500;
/** With few pieces left and nothing painted for this long, the hint button swells once. */
const STUCK_MS = 20000;
const STUCK_PIECES = 10;
/** From the last piece to Done, if the picture is whole by then (paint/keeper.js). */
const FINISH_MS = 1500;
const FINISH_STILL_MS = 500;
const BURST = { count: 46, power: 1 };
/** The blurred picture stays at most this long over the one that is being drawn. */
const WAIT_FOR_DRAWING_MS = 600;
/** The ring round a hinted piece lies this far outside the piece's inner circle (paint/anim.js). */
const RING_PX = 12;

/**
 * The screen contract of SPEC 8.6.
 * @param {HTMLElement} root
 * @param {Object} ctx
 * @param {{params: {id: string}, signal: AbortSignal}} route
 */
export function mount(root, ctx, route) {
  const { t, sound } = ctx;
  const { id } = route.params;
  const gone = route.signal;

  let open = null; // the painting that is open: see openPainting

  const topbar = createTopbar({
    ctx,
    onHint: () => { if (open) open.hint(); },
    onFit: () => { if (open) open.fit(); },
    onPeek: (on) => { if (open) open.view.setPeek(on); },
  });
  const host = h('div', { class: 'paint-canvas paint-surface', role: 'img', testid: 'paint-canvas' });
  const unsaved = unsavedNotice({
    ctx, testid: 'paint-unsaved', id, strip: true, onRoom: () => ctx.navigate('#/', { state: { tidy: true } }),
  });
  const strip = h('div', { class: 'paint-strip' }, unsaved.el);
  const tray = h('div', { class: 'palettebar glass' }); // empty until the colours are known
  const el = h('div', { class: 'screen screen-bleed screen-paint', role: 'region', testid: 'screen-paint', data: { state: 'loading' } },
    host, topbar.el, strip, tray);
  const setState = (state) => { el.dataset.state = state; };

  /** What the bars cover, in CSS px. @param {{notice?: boolean}} [more] `notice`: the "Not saved" notice too, while it shows */
  function insets({ notice = false } = {}) {
    const all = el.getBoundingClientRect();
    const bar = el.querySelector('.palettebar');
    const upper = notice && unsaved.shown ? unsaved.el : topbar.el;
    return {
      top: Math.round(upper.getBoundingClientRect().bottom - all.top),
      bottom: Math.round(all.bottom - bar.getBoundingClientRect().top),
      left: 0,
      right: 0,
    };
  }

  let waiting = null;
  root.append(el);

  // ---- Opening ----

  function clearPlace() {
    if (waiting) waiting.leave();
    waiting = null;
    for (const panel of el.querySelectorAll('.panel')) panel.remove();
  }

  /** @param {string[]} words one or two lines @param {string} code */
  function showError([title, body], code) {
    clearPlace();
    const actions = [button({ text: t('common.toPaintings'), testid: 'paint-error-home', onTap: () => ctx.navigate('#/') })];
    if (code !== 'broken') actions.unshift(button({ text: t('common.retry'), kind: 'paint', testid: 'paint-error-retry', onTap: () => load({ again: true }) }));
    el.append(errorPanel({ title, body, testid: 'paint-error', code, actions }));
    setState('error');
  }

  /** @param {{code?: string}|null} error */
  function cannotLoad(error) {
    console.error('The painting could not be loaded', error);
    const { code, keys } = errorKeys('store', error);
    showError(keys.map((key) => t(key)), code);
  }

  async function load({ again = false } = {}) {
    clearPlace();
    setState('loading');
    waiting = createWaiting(insets);
    host.after(waiting.el);
    waiting.place();

    let saved;
    try {
      const store = ctx.store || (again ? await ctx.reopenStore() : null);
      if (!store) throw ctx.storeError;
      saved = await store.load(id);
    } catch (error) {
      if (!gone.aborted) cannotLoad(error);
      return;
    }
    if (gone.aborted) return;
    if (!saved) {
      if (ctx.settings.get('lastPainting') === id) ctx.settings.set('lastPainting', undefined);
      ctx.toast(t('paint.gone'));
      ctx.navigate('#/');
      return;
    }

    const newest = ctx.saver.pending(id); // may be ahead of the store
    const meta = { ...saved.meta, ...(newest && newest.fields) };
    if (meta.complete) {
      ctx.navigate(`#/done/${encodeURIComponent(id)}`, { replace: true });
      return;
    }
    el.setAttribute('aria-label', t('paint.aria', { title: meta.title }));
    topbar.setPainting(meta);
    waiting.show(meta);
    await new Promise((done) => { setTimeout(done, 0); }); // the paper first: reading an Insane one takes a moment
    if (gone.aborted) return;

    let puzzle;
    try {
      puzzle = deserializePuzzle(saved.puzzle);
    } catch (error) {
      console.error('The pieces of this painting cannot be read', error);
      showError([t('paint.broken')], 'broken');
      return;
    }

    const { progress } = newest || saved;
    // Something was saved but holds no game: that is unreadable too, and not a new painting.
    let game = createGame(puzzle, progress ? progress.game || {} : null);
    let startedAgain = false;
    if (progress && game.restoreNote.startsWith('reset')) {
      console.warn('The progress of this painting cannot be read', game.restoreNote);
      setState('asking');
      const yes = await ctx.confirm({
        title: t('reset.title'), body: t('reset.body'), ok: t('reset.ok'), cancel: t('reset.cancel'), danger: true,
      });
      if (gone.aborted) return;
      if (!yes) {
        ctx.navigate('#/');
        return;
      }
      game = createGame(puzzle);
      startedAgain = true;
    }
    try {
      openPainting({ meta, puzzle, game, photo: saved.photo, viewState: startedAgain ? null : (progress && progress.view) || null });
    } catch (error) {
      cannotLoad(error); // no canvas to be had
      return;
    }
    if (startedAgain) open.keeper.saveNow();
  }

  // ---- The open painting ----

  function openPainting({ meta, puzzle, game, photo, viewState }) {
    const { colorCount } = puzzle;
    const colors = Array.from({ length: colorCount }, (_, k) => colorCss(puzzle, k));
    const [inView, painted] = [new Uint32Array(colorCount), new Uint32Array(colorCount)];
    const undo = []; // what leaving has to take back

    // A finished colour is never held (a save between its last piece and the next colour).
    if (game.selectedColor >= 0 && game.isColorDone(game.selectedColor)) game.select(game.nextUnfinishedColor(game.selectedColor));

    let resting = true; // no gesture and no glide
    let settled = false; // resting for long enough to be offered another colour
    let settleTimer = 0;
    let hinted = -1;
    let arriving = -1; // the piece the view glides to
    let pulseAtRest = -1; // the colour whose pieces are ringed once the whole picture shows
    let paintedAt = performance.now();
    let nudged = false;
    let stale = false; // the bars are behind the game
    let closed = false;

    const fingers = watchFingers(); // before the view, whose own listeners on the host come after these
    let covered = insets(); // what the view was told
    let view;
    try {
      view = createPaintView(host, puzzle, game, { photo, insets: covered, viewState });
    } catch (error) {
      for (const back of undo) back();
      throw error;
    }
    const palette = createPalette({ ctx, puzzle, game, onTap: onPot });
    const shelf = createShelf({ ctx, colors, onOffer: (k) => { game.select(k); }, keepClear: () => (hinted >= 0 ? ringOf(hinted) : null) });
    const finder = createFinder({ ctx, onFind: goTo });
    const bubble = createWrongBubble({ ctx, colors });
    const keeper = createKeeper({ ctx, id, puzzle, game, view, onTick: nudge });
    const handOver = createHandOver({ id, host, view });
    tray.replaceWith(palette.el);
    host.after(bubble.el);
    el.append(shelf.el, finder.el);
    undo.push(createSpeedLine({ ctx, view, parent: el }));
    topbar.setPhoto(Boolean(photo));

    // ---- What the bars show ----

    /** Everything at once, always from the game. Asked for any number of times, it runs once. */
    function refresh() {
      stale = false;
      if (closed) return;
      game.remainingInRect(view.visibleRect(), inView);
      palette.show(inView);
      for (let k = 0; k < colorCount; k++) painted[k] = game.countOf(k) - game.remaining(k);
      const percent = topbar.setProgress({ filled: game.filledCount, total: game.total, level: meta.level, colors, painted });
      host.setAttribute('aria-label', t('paint.canvas', { title: meta.title, percent }));
      const done = game.selectedColor < 0;
      shelf.offer(settled && !done ? colorToOffer(inView, game.selectedColor) : -1, game.selectedColor);
      finder.show(resting && !done ? edges() : []);
    }

    function refreshSoon() {
      if (stale) return;
      stale = true;
      queueMicrotask(refresh); // a swipe paints many pieces in one turn
    }

    function leftOf(k) {
      const ids = [];
      for (let i = 0; i < game.total; i++) if (puzzle.regionColor[i] === k && !game.filled[i]) ids.push(i);
      return ids;
    }

    function edges() {
      const k = game.selectedColor;
      if (game.remaining(k) > ctx.config.FINDER_MAX_LEFT) return [];
      return edgesWithPieces(leftOf(k), puzzle.labelX, puzzle.labelY, view.visibleRect());
    }

    /** The room, and the rims of the edge arrows, take the colour in hand. */
    function light() {
      const color = colors[game.selectedColor];
      if (!color) return;
      setLight(el, color);
      el.style.setProperty('--ring-light', paintLook(color).ring);
    }

    // ---- Movement ----

    function moved() {
      clearTimeout(settleTimer);
      settled = false;
      if (!resting) return;
      resting = false;
      finder.show([]);
      shelf.offer(-1, game.selectedColor);
    }

    function rested() {
      resting = true;
      clearTimeout(settleTimer);
      settled = false;
      settleTimer = setTimeout(() => { settled = true; refreshSoon(); }, OFFER_AFTER_MS);
      if (hinted >= 0 && !isWhole(hinted)) setHint(-1);
      const there = arriving;
      arriving = -1;
      if (there >= 0) {
        shelf.uncover(ringOf(there));
        if (isUnderNotice(there)) bringOut(there);
      }
      if (pulseAtRest >= 0) {
        if (pulseAtRest === game.selectedColor) view.pulse(leftOf(pulseAtRest));
        pulseAtRest = -1;
      }
      refreshSoon();
    }

    /**
     * Change what counts as covered. The picture stays where it is; what moves it is what the painter asked for.
     * @param {{notice?: boolean}} [more] as for insets()
     */
    function cover(more) {
      const next = insets(more);
      if (next.top === covered.top && next.bottom === covered.bottom) return;
      const { scale } = view.getViewState();
      const corner = view.worldToHost(0, 0);
      covered = next;
      view.setInsets(next);
      const { x, y } = view.getViewState();
      const middle = view.worldToHost(x, y);
      view.setViewState({ x: (middle.x - corner.x) / scale, y: (middle.y - corner.y) / scale, scale });
    }

    /** Glide to a piece. What lies on it there gives way: see rested(). */
    function goTo(piece) {
      arriving = piece;
      view.zoomToRegion(piece);
    }

    const isUnderNotice = (piece) => unsaved.shown && liesOn(unsaved.el, ringOf(piece));

    /** The notice stays, so the picture moves on, until the whole picture is asked for: a piece at its edge comes out from under it. */
    function bringOut(piece) {
      const isHinted = piece === hinted;
      cover({ notice: true });
      if (isHinted) setHint(piece); // while it was covered it did not count as in view
      view.zoomToRegion(piece);
    }

    function fitWhole() {
      cover();
      view.fit(true);
    }

    /** Fingers on the picture: to tell the painter's own movements from a glide. */
    function watchFingers() {
      const fingers = new Set();
      const down = (event) => { fingers.add(event.pointerId); };
      const up = (event) => { fingers.delete(event.pointerId); };
      const listeners = { pointerdown: down, pointerup: up, pointercancel: up };
      for (const [type, listener] of Object.entries(listeners)) host.addEventListener(type, listener, true);
      undo.push(() => { for (const [type, listener] of Object.entries(listeners)) host.removeEventListener(type, listener, true); });
      return fingers;
    }

    // ---- Hint ----

    /** Its ring, at least, is inside the open area. */
    function isWhole(piece) {
      const { x0, y0, x1, y1 } = view.visibleRect();
      const x = puzzle.labelX[piece];
      const y = puzzle.labelY[piece];
      const r = puzzle.labelR[piece];
      return x - r >= x0 && x + r <= x1 && y - r >= y0 && y + r <= y1;
    }

    /** The ring round a piece. @returns {{x: number, y: number, r: number}} CSS px in the window */
    function ringOf(piece) {
      return { ...view.pieceToClient(piece), r: puzzle.labelR[piece] * view.getViewState().scale + RING_PX };
    }

    /** Say which piece it is, but not on top of it. A toast has one place on this screen, so there the ring alone answers. */
    function sayWhere(piece) {
      ctx.toast(t('paint.hintHere'));
      const box = document.querySelector('#toasts .toast');
      if (box && liesOn(box, ringOf(piece), { fresh: true })) box.remove();
    }

    function setHint(piece) {
      hinted = piece;
      if (piece < 0) delete host.dataset.hint;
      else host.dataset.hint = String(piece);
    }

    function hint() {
      if (el.dataset.state !== 'ready') return;
      const { x, y } = view.getViewState();
      const again = hinted >= 0 && isWhole(hinted) ? hinted : -1;
      if (again >= 0) {
        // Asked twice, the game may name another piece, because one at the edge never gets to the middle.
        if (isUnderNotice(again)) bringOut(again); // it has come since
        else {
          shelf.uncover(ringOf(again));
          sayWhere(again);
        }
        view.pulse([again]);
        return;
      }
      const piece = game.hint(x, y);
      if (piece < 0) return;
      setHint(piece);
      goTo(piece);
    }

    function nudge() {
      if (nudged || game.selectedColor < 0 || game.remaining(game.selectedColor) > STUCK_PIECES) return;
      if (performance.now() - paintedAt < STUCK_MS || document.hidden) return;
      nudged = true;
      topbar.nudgeHint();
    }

    // ---- The palette ----

    function onPot(k) {
      if (el.dataset.state !== 'ready') return;
      if (game.isColorDone(k)) {
        sound.play('tap');
        ctx.toast(t('swatch.doneToast', { n: k + 1 }));
      } else if (k === game.selectedColor) {
        sound.play('select');
        cover();
        pulseAtRest = k; // "Where are they?"
        view.fit(true);
      } else {
        game.select(k);
      }
    }

    // ---- The game and the view ----

    const listen = (source, listeners) => {
      for (const [type, listener] of Object.entries(listeners)) undo.push(source.on(type, listener));
    };

    listen(game, {
      fill({ regionId, streak }) {
        sound.play('pop', { streak: streak - 1 });
        paintedAt = performance.now();
        nudged = false;
        if (regionId === hinted) setHint(-1);
        shelf.painted();
        keeper.saveSoon();
        refreshSoon();
      },
      select({ auto }) {
        if (!auto) sound.play('select');
        if (hinted >= 0) setHint(-1);
        paintedAt = performance.now();
        light();
        keeper.saveSoon();
        refreshSoon();
      },
      colorComplete({ color }) {
        const { x, y } = palette.middleOf(color);
        ctx.confetti.burst(x, y, { colors: [colors[color]], ...BURST });
        palette.finish(color);
        refreshSoon();
        if (game.filledCount === game.total) return;
        sound.play('colorDone');
        // The next colour is chosen in this same turn, and belongs into the save.
        queueMicrotask(() => { if (!closed && game.filledCount < game.total) keeper.saveNow(); });
      },
      complete: finish,
      bulk() {
        handOver.outdated();
        palette.settle();
        keeper.saveSoon();
        refreshSoon();
      },
    });

    listen(view, {
      move() {
        if (fingers.size > 0) {
          shelf.done('move');
          arriving = -1; // the painter has taken over
        }
        moved();
      },
      zoom() { sound.play('zoom'); },
      rest() {
        rested();
        if (el.dataset.state === 'ready') keeper.saveSoon(); // so that it opens at the same place
      },
      wrongTap(tap) {
        sound.play('wrong');
        bubble.show(tap, insets().top);
      },
      pick({ color }) {
        ctx.toast(t('paint.picked', { n: color + 1 }));
        shelf.done('hold');
      },
      stroke({ count }) { if (count > 1) shelf.done('swipe'); },
    });

    // ---- The end ----

    /** The last piece is painted. Nothing here waits for a save. */
    function finish() {
      setState('finishing');
      sound.play('complete');
      ctx.settings.set('lastPainting', undefined);
      shelf.close();
      bubble.clear();
      setHint(-1);
      topbar.endPeek();
      refresh();
      const { game: snapshot } = keeper.saveNow({ thumb: true });
      fitWhole();
      handOver.leaveAfter(reducedMotion() ? FINISH_STILL_MS : FINISH_MS).then(() => {
        ctx.navigate(`#/done/${encodeURIComponent(id)}`, {
          state: {
            first: true,
            painting: {
              id,
              meta: { ...meta, filledCount: game.total, complete: true, completedAt: Date.now(), elapsedMs: snapshot.elapsedMs },
              puzzle,
              photo,
              snapshot,
            },
          },
        });
      });
    }

    // ---- Ready ----

    open = {
      view,
      keeper,
      hint,
      fit: fitWhole,
      resize() {
        covered = insets();
        view.setInsets(covered);
        refreshSoon();
      },
      leave() {
        if (game.filledCount < game.total) keeper.saveNow({ thumb: true });
        closed = true;
        clearTimeout(settleTimer);
        handOver.stop();
        for (const back of undo.splice(0)) back();
        keeper.destroy();
        palette.destroy();
        shelf.close();
        bubble.clear();
        view.destroy();
      },
      hide() {
        keeper.rest();
        handOver.outdated(); // iPadOS may empty the canvases meanwhile; the view draws them again on the way back
        if (game.filledCount < game.total) keeper.saveNow({ thumb: true });
      },
    };
    if (window.__dabble) Object.assign(window.__dabble, { puzzle, game, view });

    palette.settle();
    light();
    refresh();
    rested();
    // The blurred picture lies where the whole painting is, so it can only stand in for that.
    if (viewState) clearPlace();
    else {
      const paper = waiting;
      waiting = null;
      Promise.race([view.whenIdle(), new Promise((done) => { setTimeout(done, WAIT_FOR_DRAWING_MS); })]).then(() => paper.leave({ softly: true }));
    }
    if (game.filledCount === game.total) {
      finish(); // the app was closed at the very end, and the game says nothing about it
      return;
    }
    ctx.settings.set('lastPainting', id);
    setState('ready');
  }

  // ---- The screen ----

  // Not only on the picture: whoever taps the palette is painting too.
  for (const type of ['pointerdown', 'pointermove', 'keydown']) {
    el.addEventListener(type, () => {
      if (type === 'pointerdown') sound.unlock();
      if (open) open.keeper.touched();
    }, { capture: true, passive: true });
  }
  const observer = new ResizeObserver(() => {
    if (open) open.resize();
    else if (waiting) waiting.place();
  });
  observer.observe(el);

  load();

  return {
    unmount() {
      observer.disconnect();
      unsaved.destroy();
      topbar.endPeek();
      topbar.destroy();
      clearPlace();
      if (open) open.leave();
      open = null;
    },
    hide() {
      topbar.endPeek();
      if (open) open.hide();
    },
    // The view draws itself again, the shell tries failed saves again, the clock waits for a touch.
    show() {},
  };
}
