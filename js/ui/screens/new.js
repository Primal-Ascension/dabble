/**
 * New painting (SPEC 8.4, screens.md 2 and 3): one screen, one route, four steps. `data-state` names
 * what shows: loading, frame, level, error; generating, gen-error; look, starting, look-error.
 *
 *   a new photo          Frame, and over it Level, and over that Generating, then Look
 *   a sample             Level, and over it Generating, then Look
 *   an earlier painting  Level, and over it Generating, then Look, or Frame after Change framing
 *
 * Every step over the first is a layer, so that Back closes it. This file knows the steps, the layers
 * and where the picture comes from; making and storing the painting is in new/job.js, and what each
 * step looks like in the other modules of new/.
 */
import { STEP_SETTLE_MS } from '../../config.js';
import { button, errorPanel, iconButton } from '../components.js';
import { h, setData } from '../dom.js';
import { createFrameStep } from './new/frame-step.js';
import { createJob } from './new/job.js';
import { createLevelStep } from './new/level-step.js';
import { createPicture } from './new/picture.js';
import { StepError, wordsFor } from './new/words.js';

/**
 * @param {HTMLElement} root
 * @param {Object} ctx
 * @param {Object} route
 */
export function mount(root, ctx, route) {
  const { t } = ctx;
  const { signal, query } = route;

  const glow = h('div', { class: 'new-glow', 'aria-hidden': true });
  const back = iconButton({ icon: 'back', label: t('common.back'), glass: true, testid: 'new-back', onTap: () => ctx.back() });
  const el = h('div', { class: 'screen screen-new', testid: 'screen-new', role: 'region', label: t('new.aria'), data: { state: 'loading' } }, glow, back);
  root.append(el);

  const source = sourceOf(ctx, route);
  if (!source) {
    ctx.navigate('#/');
    return { unmount() {} };
  }

  const picture = createPicture(ctx, source, {
    onGone(key) {
      if (signal.aborted) return;
      ctx.toast(t(key), { kind: 'error' });
      ctx.navigate('#/');
    },
  });
  /** The step that shows: 'frame', 'level' or 'work', which is Generating and then Look. */
  let step = source.kind === 'photo' ? 'frame' : 'level';
  /** What went wrong before there was a picture to go on with: {step, el}. */
  let trouble = null;
  let job = null;
  let frameStep = null;
  let frameReady = false;
  let levelReady = false;
  /** Counts what Level was asked to show, so that a late answer to an earlier question is dropped. */
  let asked = 0;
  /** True once Level has shown, after which its cards no longer rise. */
  let risen = false;
  /** What the painter sees as one step: 'frame', 'level', 'generating' or 'look'. */
  let shownStep = step;
  let settleTimer = 0;

  const levelStep = createLevelStep({ ctx, screen: el, suggested: query.level, onLevel: startJob, onChangePhoto: () => changePhoto('library') });
  if (source.kind === 'photo') frameStep = makeFrameStep();
  el.append(...[frameStep && frameStep.el, levelStep.el].filter(Boolean));

  function makeFrameStep() {
    return createFrameStep({
      ctx,
      onChange: (framing) => picture.setFraming(framing),
      onNext: leaveFrame,
      onChangePhoto: () => changePhoto('library'),
    });
  }

  // ---- what shows

  function sync() {
    const failed = trouble && trouble.step === step;
    if (trouble) trouble.el.hidden = !failed;
    if (frameStep) frameStep.el.hidden = step !== 'frame' || Boolean(failed);
    levelStep.el.hidden = step !== 'level' || Boolean(failed);
    levelStep.el.classList.toggle('is-rising', step === 'level' && !risen);
    back.hidden = step === 'work' && Boolean(job) && !job.looking;
    layout();
    const shows = step !== 'work' || !job ? step : job.looking ? 'look' : 'generating';
    if (shows !== shownStep) settle();
    shownStep = shows;
    setData(el, {
      step,
      level: step === 'work' && job ? job.level.id : null,
      state: step === 'work' && job ? job.state
        : failed ? 'error'
          : step === 'frame' ? (frameReady ? 'frame' : 'loading') : (levelReady ? 'level' : 'loading'),
    });
  }

  /**
   * A new step takes no tap for a moment (new.css), or the second one of a double tap would land on it: also
   * the first step, which comes under a finger that tapped at Home, and a step that comes back after Try again.
   */
  function settle() {
    clearTimeout(settleTimer);
    el.dataset.settling = 'true';
    settleTimer = setTimeout(() => { delete el.dataset.settling; }, STEP_SETTLE_MS);
  }

  function layout() {
    if (step === 'frame' && frameStep) frameStep.layout();
    else if (step === 'level') levelStep.layout();
    else if (job) job.layout();
  }

  function goTo(next) {
    if (step === 'level') {
      risen = true;
      asked++;
      levelStep.pause();
    }
    step = next;
    if (trouble && trouble.step !== next && next !== 'work') clearTrouble();
    sync();
    if (next === 'level') fillLevel();
    const heading = next === 'work' ? job.heading : (next === 'frame' ? frameStep : levelStep).heading;
    heading.focus({ preventScroll: true });
  }

  function light(url) { glow.style.backgroundImage = `url("${url}")`; }

  function clearTrouble() {
    if (trouble) trouble.el.remove();
    trouble = null;
  }

  /**
   * The panel in place of a picture that did not open.
   * @param {'frame'|'level'} at the step it belongs to
   * @param {any} error
   * @param {() => void} again repeats what failed
   */
  function showTrouble(at, error, again) {
    clearTrouble();
    const { code, lines } = wordsFor(t, error);
    const what = error instanceof StepError ? error.what : 'photo';
    const camera = source.source === 'camera' && code !== 'black';
    const retry = (what !== 'photo' || code === 'memory') && button({
      text: t('common.retry'), icon: 'retry', kind: 'paint', testid: 'new-error-retry',
      onTap() {
        clearTrouble();
        sync();
        again();
        settle();
      },
    });
    const pick = (from, main) => button({
      text: t(`home.${from}`), icon: from === 'camera' ? 'camera' : 'photo', kind: main && !retry ? 'paint' : 'plain',
      testid: `new-error-${from}`, onTap: () => changePhoto(from),
    });
    const photos = [pick('camera', camera), pick('library', !camera)];
    const panel = errorPanel({
      title: lines[0], body: lines[1], testid: 'new-error', code,
      actions: [retry, ...(camera ? photos : photos.reverse())].filter(Boolean),
    });
    panel.classList.add('new-error');
    trouble = { step: at, el: panel };
    el.append(panel);
    sync();
  }

  // ---- Frame

  async function openFrame() {
    try {
      const opened = await picture.opened();
      if (signal.aborted) return;
      frameStep.open(opened, picture.framing);
      light(opened.url);
      frameReady = true;
      sync();
    } catch (error) {
      if (signal.aborted || error.name === 'AbortError') return;
      showTrouble('frame', error, openFrame);
    }
  }

  let closingFrame = false;

  /** Pick a level. */
  function leaveFrame() {
    if (step !== 'frame' || closingFrame) return;
    if (source.kind === 'photo') {
      ctx.openLayer((reason) => { if (reason === 'back') goTo('frame'); });
      goTo('level');
    } else {
      closingFrame = true;
      ctx.closeLayer(); // Level lies under it, and shows when it goes
    }
  }

  /** Change framing, from Look. */
  function reframe() {
    if (source.kind === 'photo') {
      dropJob();
      goTo('frame');
      ctx.closeLayer(2);
      return;
    }
    dropJob();
    if (!frameStep) {
      frameStep = makeFrameStep();
      el.append(frameStep.el);
    }
    closingFrame = false;
    ctx.closeLayer();
    ctx.openLayer((reason) => { if (reason === 'back' || closingFrame) goTo('level'); });
    goTo('frame');
    openFrame();
  }

  // ---- Level

  /** The photo as it is framed now, then the windows. */
  async function fillLevel() {
    const mine = ++asked;
    const stale = () => signal.aborted || mine !== asked;
    const key = picture.key;
    if (levelReady !== key) {
      levelReady = false;
      sync();
    }
    try {
      const framed = await picture.framed();
      if (stale()) return;
      levelStep.setCurrent(source.level);
      if (levelReady !== key) {
        await levelStep.setPhoto(framed.url, framed.width / framed.height);
        if (stale()) return;
        light(framed.url);
        levelReady = key;
        sync();
      }
      const windows = { url: framed.url, size: framed.easySize, image: null, focus: framed.focus, key: `${key} ${JSON.stringify(framed.focus)}` };
      levelStep.setPicture(windows);
      const image = await picture.easyImage().catch((error) => {
        console.warn('No picture for the windows', error); // they show the plain photo
        return null;
      });
      if (!stale() && image) levelStep.setPicture({ ...windows, image, size: { width: image.width, height: image.height } });
    } catch (error) {
      if (stale() || error.name === 'AbortError') return;
      showTrouble('level', error, fillLevel);
    }
  }

  async function changePhoto(from) {
    const file = await ctx.intake.pickPhoto(from);
    if (!file || signal.aborted) return;
    ctx.navigate('#/new', { state: { file, source: from } });
  }

  // ---- Generating and Look

  function dropJob() {
    if (job) job.drop();
    job = null;
  }

  function startJob(levelId) {
    if (step !== 'level' || job) return;
    ctx.openLayer((reason) => {
      if (reason !== 'back') return;
      dropJob();
      goTo('level');
    });
    job = createJob({ ctx, host: el, picture, source, level: ctx.config.levelById(levelId), onChange: sync, onReframe: reframe });
    goTo('work');
    job.run();
  }

  // ---- the page

  const watcher = new ResizeObserver(() => { if (!signal.aborted) layout(); });
  watcher.observe(el);
  sync();
  if (step === 'frame') {
    frameStep.open(null);
    openFrame();
  } else {
    levelStep.setPhoto(null);
    fillLevel();
  }
  settle();

  return {
    hide() { if (job) job.hide(); },
    show() { if (job) job.show(); },
    unmount() {
      clearTimeout(settleTimer);
      watcher.disconnect();
      dropJob();
      if (frameStep) frameStep.destroy();
      levelStep.destroy();
      picture.destroy();
    },
  };
}

/**
 * What the route asks for.
 * @returns {{kind: 'photo'|'sample'|'painting', title: string, [key: string]: any}|null} null when
 *   there is nothing to open, and the screen gives way to Home
 */
function sourceOf(ctx, { query, state }) {
  if (query.sample !== undefined) {
    const sample = ctx.intake.SAMPLES.find(({ id }) => id === query.sample);
    return sample ? { kind: 'sample', id: sample.id, title: sample.title } : null;
  }
  // Its title and level are filled in once it is loaded.
  if (query.from !== undefined) return { kind: 'painting', id: query.from, title: '', level: null };
  if (state && state.file) {
    return { kind: 'photo', blob: state.file, title: ctx.format.date(Date.now()), source: state.source || 'library', frame: null, focus: null };
  }
  const draft = ctx.draft.get();
  return draft ? { ...draft, kind: 'photo' } : null;
}
