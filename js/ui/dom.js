/** Small helpers for building and wiring elements. */
import { LONG_PRESS_MS, TAP_SLOP_PX } from '../config.js';

/**
 * Create an element.
 *
 *     h('button', { class: 'btn', testid: 'home-camera', onclick: start }, icon('camera'), 'Take photo')
 *
 * Special names: `testid` (data-testid), `label` (aria-label), `style` (an object; custom
 * properties too), `data` (an object for data- attributes), `on...` (a listener). Everything else
 * is an attribute. null and undefined are left out; so is false, except for aria- attributes.
 * @param {string} tag
 * @param {Object<string, any>|null} [props]
 * @param {...(Node|string|number|null|undefined|false|Array)} children
 * @returns {HTMLElement}
 */
export function h(tag, props, ...children) {
  const el = document.createElement(tag);
  for (const [name, value] of Object.entries(props || {})) {
    if (value === null || value === undefined) continue;
    if (name === 'testid') el.dataset.testid = value;
    else if (name === 'label') el.setAttribute('aria-label', value);
    else if (name === 'style') setStyle(el, value);
    else if (name === 'data') setData(el, value);
    else if (name.startsWith('on')) el.addEventListener(name.slice(2), value);
    else if (name.startsWith('aria-')) el.setAttribute(name, String(value));
    else if (value !== false) el.setAttribute(name, value === true ? '' : String(value));
  }
  for (const child of children.flat(Infinity)) {
    if (child !== null && child !== undefined && child !== false) el.append(child instanceof Node ? child : String(child));
  }
  return el;
}

/**
 * Set several style properties, custom ones included.
 * @param {HTMLElement} el
 * @param {Object<string, string|number>} style
 */
export function setStyle(el, style) {
  for (const [name, value] of Object.entries(style)) {
    if (name.startsWith('--')) el.style.setProperty(name, String(value));
    else el.style[name] = value;
  }
}

/**
 * Set several data- attributes; null or undefined removes one.
 * @param {HTMLElement} el
 * @param {Object<string, any>} data keys in camel case
 */
export function setData(el, data) {
  for (const [name, value] of Object.entries(data)) {
    if (value === null || value === undefined) delete el.dataset[name];
    else el.dataset[name] = String(value);
  }
}

/**
 * An element from markup written in this app. Never pass it anything that came from a person or a file.
 * @param {string} markup one element
 * @returns {Element}
 */
export function fromMarkup(markup) {
  const template = document.createElement('template');
  template.innerHTML = markup;
  return template.content.firstElementChild;
}

/** @returns {boolean} asked afresh each time, because the setting can change while the app is open */
export const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/** The click comes this soon after the finger is lifted. */
const LIFT_CLICK_MS = 400;

/**
 * What a long press opens lies under the finger, and the click of lifting it would choose whatever is
 * there. So that click counts for nothing, wherever it lands. A click that no touch precedes (a
 * keyboard, VoiceOver) counts again a moment after the finger has gone.
 */
function ignoreThisTouch() {
  const swallow = (event) => { event.preventDefault(); event.stopImmediatePropagation(); };
  const over = new AbortController();
  const options = { capture: true, signal: over.signal };
  const lifted = () => setTimeout(() => over.abort(), LIFT_CLICK_MS);
  window.addEventListener('click', swallow, options);
  window.addEventListener('pointerdown', () => over.abort(), options);
  window.addEventListener('pointerup', lifted, options);
  window.addEventListener('pointercancel', lifted, options);
}

/**
 * Hear a long press. The click that follows it is swallowed, so it never counts as a tap as well, nor
 * as one on what the long press has opened.
 * @param {HTMLElement} el
 * @param {(event: PointerEvent) => void} fn called while the finger is still down
 * @returns {() => void} stops it
 */
export function onLongPress(el, fn) {
  let timer = 0;
  let x = 0;
  let y = 0;
  const cancel = () => { clearTimeout(timer); timer = 0; };
  const listeners = {
    pointerdown(e) {
      cancel();
      if (!e.isPrimary || e.button > 0) return;
      ({ clientX: x, clientY: y } = e);
      timer = setTimeout(() => { ignoreThisTouch(); fn(e); }, LONG_PRESS_MS);
    },
    pointermove(e) {
      if (timer && Math.hypot(e.clientX - x, e.clientY - y) > TAP_SLOP_PX) cancel();
    },
    pointerup: cancel,
    pointercancel: cancel,
    pointerleave: cancel,
    contextmenu(e) { e.preventDefault(); },
  };
  for (const [type, listener] of Object.entries(listeners)) el.addEventListener(type, listener, true);
  return () => {
    cancel();
    for (const [type, listener] of Object.entries(listeners)) el.removeEventListener(type, listener, true);
  };
}
