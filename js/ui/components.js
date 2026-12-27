/**
 * The parts every screen is built from, in the Studio Dark look. dev/components.html shows them all.
 *
 * Each function returns an element (or a small object with `el` and setters). None of them keeps
 * state of the app, and none knows a service: the screen passes texts and handlers in.
 *
 * Sounds: the shell plays `tap` for every button by itself. `data-sound` on the button names another
 * sound, and "none" leaves it to the screen. Every function that makes a button takes `sound`.
 */
import { drip, emptyArt, icon } from './icons.js';
import { h, setData } from './dom.js';
import { paintLook } from './paint-look.js';
import { format, t } from './strings.js';

// ---- Buttons ---------------------------------------------------------------------------------

/**
 * @param {Object} options
 * @param {string} options.text
 * @param {string} [options.icon] a name from icons.js
 * @param {'paint'|'plain'|'glass'|'quiet'|'danger'} [options.kind] 'paint' is the one glossy main button
 * @param {'s'|'m'|'l'} [options.size] 44, 52 or 66 px high
 * @param {boolean} [options.block] as wide as its place
 * @param {string} [options.testid]
 * @param {string} [options.label] accessible name when it differs from the text
 * @param {string} [options.sound]
 * @param {(event: MouseEvent) => void} [options.onTap]
 * @returns {HTMLButtonElement}
 */
export function button({ text, icon: name, kind = 'plain', size = 'm', block, testid, label, sound, onTap }) {
  const looks = { paint: 'btn-paint', glass: 'glass', quiet: 'btn-quiet', danger: 'btn-danger' };
  const classes = ['btn', looks[kind], size !== 'm' && `btn-${size}`, block && 'btn-block'];
  return h('button', {
    type: 'button', class: classes.filter(Boolean).join(' '), testid, label, onclick: onTap, data: { sound },
  }, name && icon(name), text);
}

/**
 * A round button with only an icon. It always needs a label.
 * @param {{icon: string, label: string, glass?: boolean, pressed?: boolean, testid?: string,
 *   sound?: string, onTap?: (event: MouseEvent) => void}} options `pressed` makes it a switch
 * @returns {HTMLButtonElement}
 */
export function iconButton({ icon: name, label, glass, pressed, testid, sound, onTap }) {
  return h('button', {
    type: 'button', class: `icon-btn${glass ? ' glass' : ''}`, label, testid, onclick: onTap,
    'aria-pressed': pressed, data: { sound },
  }, icon(name));
}

/**
 * Grey a button out but leave it tappable, so that a tap can still say why it does not work.
 * @param {HTMLElement} el
 * @param {boolean} unavailable
 */
export function setUnavailable(el, unavailable) {
  if (unavailable) el.setAttribute('aria-disabled', 'true');
  else el.removeAttribute('aria-disabled');
}

/**
 * An on and off switch. The caller changes it with `setSwitch`, usually from settings.onChange.
 * @param {{label: string, on: boolean, testid?: string, sound?: string, onTap?: () => void}} options
 * @returns {HTMLButtonElement}
 */
export function switchControl({ label, on, testid, sound, onTap }) {
  return h('button', {
    type: 'button', class: 'switch', role: 'switch', 'aria-checked': on, label, testid, onclick: onTap, data: { sound },
  });
}

/** @param {HTMLElement} el @param {boolean} on */
export const setSwitch = (el, on) => el.setAttribute('aria-checked', String(on));

/**
 * One line of a sheet: words on the left, a control or nothing on the right.
 * @param {{text: string, note?: string, control?: Node, testid?: string, noteTestid?: string}} options
 * @returns {HTMLElement}
 */
export function row({ text, note, control, testid, noteTestid }) {
  return h('div', { class: 'row', testid }, h('span', null, text, note && h('small', { testid: noteTestid }, note)), control);
}

/** @param {{title: string, close?: HTMLElement}} options @returns {HTMLElement} the top of a sheet */
export const sheetHead = ({ title, close }) => h('div', { class: 'sheet-head' }, h('h2', null, title), close);

/**
 * One choice in a small menu (`ctx.sheet` with `variant: 'menu'`).
 * @param {{text: string, icon: string, danger?: boolean, testid?: string, onTap?: () => void}} options
 * @returns {HTMLButtonElement}
 */
export function menuItem({ text, icon: name, danger, testid, onTap }) {
  return h('button', { type: 'button', class: `menu-item${danger ? ' is-danger' : ''}`, testid, onclick: onTap }, icon(name), text);
}

/**
 * A text field with its name above it.
 * @param {{label: string, value?: string, max?: number, testid?: string}} options
 * @returns {{el: HTMLElement, input: HTMLInputElement}}
 */
export function field({ label, value = '', max, testid }) {
  const input = h('input', { type: 'text', testid, maxlength: max, autocomplete: 'off', enterkeyhint: 'done' });
  input.value = value;
  return { el: h('label', { class: 'field' }, h('span', null, label), input), input };
}

// ---- Progress --------------------------------------------------------------------------------

const clamp = (share) => Math.min(1, Math.max(0, share || 0));
const SVG = 'http://www.w3.org/2000/svg';

/**
 * A ring that fills clockwise.
 * @param {{share: number, color?: string, size?: number}} options `share` 0 to 1
 * @returns {{el: SVGElement, set: (share: number) => void}}
 */
export function ring({ share, color, size = 44 }) {
  const el = document.createElementNS(SVG, 'svg');
  el.setAttribute('viewBox', `0 0 ${size} ${size}`);
  el.setAttribute('aria-hidden', 'true');
  for (const part of ['track', 'val']) {
    const circle = document.createElementNS(SVG, 'circle');
    circle.setAttribute('class', part);
    circle.setAttribute('pathLength', '100');
    for (const [name, value] of [['cx', size / 2], ['cy', size / 2], ['r', size / 2 - 2.5]]) circle.setAttribute(name, value);
    el.append(circle);
  }
  if (color) el.style.setProperty('--ring', color);
  const set = (value) => {
    el.style.setProperty('--p', String(clamp(value)));
    el.setAttribute('class', `ring${value > 0 ? '' : ' is-zero'}`);
  };
  set(share);
  return { el, set };
}

/**
 * Progress drawn in the colours already on the paper. `mix` comes from paintMix() in paint-look.js.
 * @param {{share?: number, mix?: string, large?: boolean}} [options]
 * @returns {{el: HTMLElement, set: (share: number, mix?: string) => void}}
 */
export function paintLine({ share = 0, mix, large } = {}) {
  const el = h('div', { class: `paintline${large ? ' paintline-l' : ''}` }, h('i'));
  const set = (value, colors) => {
    el.style.setProperty('--p', String(clamp(value)));
    if (colors) el.style.setProperty('--mix', colors);
  };
  set(share, mix);
  return { el, set };
}

// ---- Palette --------------------------------------------------------------------------------

/** The ring stops here until the colour is finished, so that "nearly" never looks like "done". Its
    round ends take 3% of the way round by themselves. */
const RING_MAX = 0.94;

/**
 * A pot of paint in the palette bar.
 * @param {{n: number, color: string, onTap?: (event: MouseEvent) => void}} options `n` is the number people see
 * @returns {{el: HTMLButtonElement, set: (state: {left: number, total: number, selected?: boolean,
 *   inView?: boolean}) => void}} `set` draws the whole state again; call it once before showing it
 */
export function swatch({ n, color, onTap }) {
  const look = paintLook(color);
  const progress = ring({ share: 0, color: look.ring, size: 54 });
  const blob = h('span', { class: 'swatch-blob wet' });
  const count = h('span', { class: 'swatch-count num' });
  const el = h('button', {
    type: 'button', class: 'swatch', testid: `swatch-${n}`, onclick: onTap, data: { sound: 'none' },
    style: { '--c': look.color, '--on': look.on },
  }, h('span', { class: 'swatch-pot' }, progress.el, blob, h('span', { class: 'swatch-dot' })), count);
  let shownDone = null;

  const set = ({ left, total, selected = false, inView = false }) => {
    const done = left === 0;
    el.classList.toggle('is-finished', done);
    el.classList.toggle('is-selected', selected && !done);
    el.classList.toggle('has-rim', look.rim);
    el.setAttribute('aria-pressed', String(selected && !done));
    el.setAttribute('aria-label', done ? t('swatch.ariaDone', { n }) : t(inView ? 'swatch.ariaInView' : 'swatch.aria', { n, left }));
    setData(el, { left, total, selected: selected && !done, done, inView });
    progress.set(done ? 1 : Math.min(RING_MAX, 1 - left / total));
    if (done !== shownDone) blob.replaceChildren(done ? icon('check') : String(n));
    shownDone = done;
    count.textContent = done ? '' : selected ? t('swatch.left', { left }) : format.count(left);
  };
  return { el, set };
}

// ---- Cards ----------------------------------------------------------------------------------

/**
 * A level as a window cut into the painter's own picture: taller, denser and hotter as it gets harder.
 * @param {{level: Object, tag?: string, tagTestid?: string, onTap?: (event: MouseEvent) => void}} options
 *   `level` from LEVELS; `tag` a few words hung on the card
 * @returns {{el: HTMLButtonElement, window: HTMLElement, addTag: (text: string, testid?: string) => void}}
 *   put the preview into `window`; an element of class `art` there fills it. `addTag` hangs a tag on
 *   the card that is only known later
 */
export function levelCard({ level, tag, tagTestid, onTap }) {
  const time = level.estimate[0].toUpperCase() + level.estimate.slice(1);
  const facts = { pieces: level.targetRegions, colours: level.colors };
  const [before, after] = t('level.pieces', { pieces: '|' }).split('|');
  const view = h('span', { class: 'level-window' });
  const el = h('button', {
    type: 'button', class: `level-card lv-${level.id}`, testid: `level-${level.id}`, onclick: onTap,
    label: `${t('level.aria', { level: level.name, ...facts, time })}. ${level.tagline}`,
  },
  view,
  level.id === 'insane' && drip(),
  h('span', { class: 'level-body' },
    h('span', { class: 'level-name' }, level.name),
    h('span', { class: 'level-pieces num' }, before.trim(), h('b', null, format.count(level.targetRegions)), after.trim()),
    h('span', { class: 'level-tagline' }, level.tagline),
    h('span', { class: 'level-meta' }, t('level.colours', facts), h('br'), time),
    h('span', { class: 'level-go wet' }, icon('arrow'))));
  const addTag = (text, testid) => el.append(h('span', { class: 'level-tag', testid }, text));
  if (tag) addTag(tag, tagTestid);
  return { el, window: view, addTag };
}

/**
 * A picture. Without one it is blank paper.
 * @param {{url?: string|null, alt?: string}} [options]
 * @returns {HTMLElement}
 */
export function art({ url = null, alt } = {}) {
  return h('span', {
    class: 'art', role: alt ? 'img' : null, label: alt, 'aria-hidden': alt ? null : true,
    style: url ? { backgroundImage: `url("${url}")` } : {},
  });
}

/**
 * A built-in picture to start from.
 * @param {{title: string, url?: string|null, testid?: string, onTap?: (event: MouseEvent) => void}} options
 * @returns {{el: HTMLButtonElement, setPicture: (url: string) => void}}
 */
export function sampleCard({ title, url, testid, onTap }) {
  const picture = art({ url });
  const el = h('button', { type: 'button', class: 'sample', testid, onclick: onTap }, picture, h('b', null, title));
  return { el, setPicture: (next) => { picture.style.backgroundImage = `url("${next}")`; } };
}

/**
 * A painting on the gallery wall. A finished one gets a white frame and a tick.
 * @param {{id: string, title: string, status: string, label: string, filled: number, total: number,
 *   complete: boolean, url?: string|null, color?: string, unsaved?: boolean,
 *   onOpen?: (event: MouseEvent) => void, onMore?: (event: MouseEvent) => void}} options `label` is
 *   the accessible name of the card, `color` that of its ring
 * @returns {{el: HTMLElement, card: HTMLButtonElement, more: HTMLButtonElement}}
 */
export function tile({ id, title, status, label, filled, total, complete, url, color, unsaved, onOpen, onMore }) {
  const mark = complete
    ? h('span', { class: 'tile-ring is-done', testid: `card-progress-${id}`, 'aria-hidden': true }, icon('check'))
    : h('span', { class: 'tile-ring num', testid: `card-progress-${id}`, 'aria-hidden': true },
      ring({ share: filled / total, color }).el, format.percent(filled, total).slice(0, -1));
  const card = h('button', {
    type: 'button', class: 'tile', testid: `card-${id}`, label, onclick: onOpen,
    data: { complete, filled, total, unsaved: unsaved ? true : null },
  },
  h('span', { class: `tile-pic${complete ? ' framed' : ''}` }, art({ url })),
  h('span', { class: 'tile-info' }, mark, h('span', null, h('b', null, title), h('small', null, status))));
  const more = iconButton({ icon: 'more', label: t('card.more', { title }), testid: `card-more-${id}`, onTap: onMore });
  more.classList.add('tile-more');
  return { el: h('div', { class: 'tile-wrap' }, card, more), card, more };
}

// ---- Things to know -------------------------------------------------------------------------

/**
 * One row that says one thing. With `onTap` the words are the button; `actions` stand beside it.
 * @param {{text: string, icon?: string, picture?: HTMLElement, danger?: boolean, strip?: boolean,
 *   testid?: string, actions?: HTMLElement[], onTap?: (event: MouseEvent) => void}} options `strip`
 *   for the short glass form on Paint
 * @returns {HTMLElement}
 */
export function notice({ text, icon: name = 'info', picture, danger, strip, testid, actions = [], onTap }) {
  const inside = [picture || icon(name), h('span', null, text)];
  const main = onTap
    ? h('button', { type: 'button', class: 'notice-main', testid, onclick: onTap }, inside)
    : h('div', { class: 'notice-main', testid }, inside);
  const looks = ['notice', danger && 'is-danger', strip && 'notice-strip glass'];
  return h('div', { class: looks.filter(Boolean).join(' '), role: danger ? 'status' : null }, main, actions);
}

/** @returns {boolean} true on plain http, where nothing works offline and paintings stay at this address */
export const isTestCopy = () => !window.isSecureContext;

/** @returns {boolean} true in a Safari tab on the iPad; only Safari there knows `navigator.standalone` */
export const inSafariTab = () => navigator.standalone === false;

/** @returns {HTMLElement} the line "Test copy: ..." for Home's header; show it when `isTestCopy()` */
export const testCopyNotice = () => notice({ text: t('home.testCopy'), icon: 'info', strip: true, testid: 'home-test-copy' });

/**
 * "Put Dabble on your Home Screen"; show it when `inSafariTab()`, before the first painting is made.
 * @param {{hasPaintings: boolean, onClose: () => void}} options with paintings there already, it says
 *   that they stay in Safari
 * @returns {HTMLElement}
 */
export function installTip({ hasPaintings, onClose }) {
  return h('section', { class: 'install', testid: 'install-tip', label: t('install.title') },
    h('span', { class: 'dot wet' }, icon('install')),
    h('div', { class: 'install-text' },
      h('b', null, t('install.title')),
      h('span', { testid: 'install-why' }, t('install.why')), ' ',
      h('strong', { testid: 'install-steps' }, t('install.steps')),
      hasPaintings && h('div', { testid: 'install-warning' }, t('install.warning'))),
    button({ text: t('install.later'), size: 's', testid: 'install-close', onTap: onClose }));
}

/**
 * A first-run tip on bright paper. A tap puts it away.
 * @param {{text: string, icon?: string, testid?: string, onTap?: () => void}} options
 * @returns {HTMLButtonElement}
 */
export function tip({ text, icon: name = 'touch', testid, onTap }) {
  return h('button', { type: 'button', class: 'tip', testid, onclick: onTap }, h('span', { class: 'dot wet' }, icon(name)), text);
}

/**
 * Takes the place of something that could not be shown: a title, one line and one or two buttons.
 * @param {{title: string, body?: string, testid?: string, code?: string, actions?: HTMLElement[]}} options
 * @returns {HTMLElement}
 */
export function errorPanel({ title, body, testid, code, actions = [] }) {
  return h('div', { class: 'panel', role: 'alert', testid, data: { code } },
    h('span', { class: 'dot wet dot-danger' }, icon('warn')),
    h('b', null, title), body && h('p', null, body),
    actions.length > 0 && h('div', { class: 'panel-actions' }, actions));
}

/** @param {{title: string, body: string, testid?: string}} options @returns {HTMLElement} the bare wall */
export const emptyPanel = ({ title, body, testid }) => h('div', { class: 'empty', testid }, emptyArt(), h('b', null, title), h('p', null, body));
