/**
 * Toast, confirm dialog and sheet: what `ctx.toast`, `ctx.confirm` and `ctx.sheet` show.
 * The builders are exported for dev/components.html, which shows them without a shell.
 */
import { icon } from './icons.js';
import { button } from './components.js';
import { h, reducedMotion } from './dom.js';

const TOAST_MS = { info: 3000, error: 6000 };
const LEAVE_MS = 160; // as in components.css, .layer.is-leaving
const MENU_GAP = 8;
const EDGE = 16;

/** @param {string} text @param {'info'|'error'} kind @returns {HTMLElement} */
export function toastBox(text, kind) {
  const failed = kind === 'error';
  return h('div', { class: 'toast glass', role: 'status', testid: 'toast', data: { kind } },
    h('span', { class: `dot wet${failed ? ' dot-danger' : ''}` }, icon(failed ? 'warn' : 'check')), h('span', null, text));
}

/**
 * @param {{title: string, body?: string, ok: string, cancel: string, danger?: boolean}} texts
 * @param {(answer: boolean) => void} answer
 * @returns {{el: HTMLElement, first: HTMLElement}} `first` is the safe answer, which gets the focus
 */
export function confirmBox({ title, body, ok, cancel, danger }, answer) {
  const safe = button({ text: cancel, testid: 'confirm-cancel', onTap: () => answer(false) });
  const el = h('div', { class: 'dialog', role: 'alertdialog', 'aria-modal': true, label: title, testid: 'confirm' },
    h('h2', null, title),
    body && h('p', { testid: 'confirm-body' }, body),
    h('div', { class: 'dialog-actions' }, safe,
      button({ text: ok, kind: danger ? 'danger' : 'paint', testid: 'confirm-ok', onTap: () => answer(true) })));
  return { el, first: safe };
}

/**
 * @param {string} label
 * @param {HTMLElement} content
 * @param {'sheet'|'menu'|'dialog'} variant 'dialog' stands high on the screen, clear of the keyboard
 * @param {string} [testid]
 * @returns {HTMLElement}
 */
export function sheetBox(label, content, variant = 'sheet', testid) {
  const props = { role: 'dialog', 'aria-modal': true, label, tabindex: -1, testid };
  if (variant === 'menu') return h('div', { ...props, class: 'menu glass' }, content);
  if (variant === 'dialog') return h('div', { ...props, class: 'dialog dialog-high' }, content);
  return h('div', { ...props, class: 'sheet' }, h('div', { class: 'sheet-body scroll' }, content));
}

/** Put a menu beside its button: below if there is room, else above, always inside the host. */
function placeMenu(menu, anchor, host) {
  const room = host.getBoundingClientRect();
  const at = anchor.getBoundingClientRect();
  const { offsetWidth: width, offsetHeight: height } = menu;
  const left = Math.min(Math.max(at.right - width, room.left + EDGE), room.right - EDGE - width);
  const below = at.bottom + MENU_GAP + height <= room.bottom - EDGE;
  const top = Math.max(room.top + EDGE, below ? at.bottom + MENU_GAP : at.top - MENU_GAP - height);
  menu.style.left = `${left - room.left}px`;
  menu.style.top = `${top - room.top}px`;
  menu.style.transformOrigin = below ? '100% 0' : '100% 100%';
}

/** Let a picture of the closed layer fade, so that the real one can go at once. */
function fadeCopy(layer) {
  if (reducedMotion()) return;
  const copy = layer.cloneNode(true);
  for (const el of copy.querySelectorAll('[data-testid], [id]')) {
    el.removeAttribute('data-testid');
    el.removeAttribute('id');
  }
  copy.classList.add('is-leaving');
  copy.setAttribute('aria-hidden', 'true');
  copy.inert = true;
  layer.after(copy);
  setTimeout(() => copy.remove(), LEAVE_MS);
}

/**
 * @param {{layers: HTMLElement, toasts: HTMLElement, screen: HTMLElement,
 *   nav: {openLayer: Function, closeLayerOf: Function}}} parts the hosts from index.html, and the history
 * @returns {{toast: Function, confirm: Function, sheet: Function}} see `ctx` in app.js
 */
export function createOverlays({ layers: host, toasts, screen, nav }) {
  let toastTimer = 0;
  /** Open layers, lowest first. Only the top one can be touched or read out. */
  const open = [];

  function updateInert() {
    screen.inert = open.length > 0;
    // A toast would lie over the buttons of what is open: it stands at the top until that is gone.
    toasts.toggleAttribute('data-over-layer', open.length > 0);
    open.forEach((layer, i) => { layer.inert = i < open.length - 1; });
  }

  /**
   * Show a panel over everything. `gone` runs once, however it is closed: with 'back' after the
   * painter turned back (a tap beside the panel is the same as Back), with 'done' after `close()` or a
   * change of screen.
   */
  function show(panel, { clear, focus, anchor, gone }) {
    const before = document.activeElement;
    const layer = h('div', { class: 'layer' }, h('div', { class: `scrim${clear ? ' scrim-clear' : ''}`, onclick: () => nav.closeLayerOf(handle, 'back') }), panel);
    const place = () => { if (anchor && anchor.isConnected) placeMenu(panel, anchor, host); };
    const handle = nav.openLayer((reason) => {
      window.removeEventListener('resize', place);
      open.splice(open.indexOf(layer), 1);
      fadeCopy(layer);
      layer.remove();
      updateInert();
      if (before && before.isConnected && before !== document.body) before.focus({ preventScroll: true });
      gone(reason);
    });
    host.append(layer);
    open.push(layer);
    updateInert();
    place();
    window.addEventListener('resize', place);
    (focus || panel).focus({ preventScroll: true });
    return { close: () => { nav.closeLayerOf(handle); } };
  }

  return {
    toast(text, { kind = 'info' } = {}) {
      clearTimeout(toastTimer);
      const box = toastBox(text, kind);
      const hide = () => box.remove();
      box.addEventListener('click', hide);
      // On Done, where toasts stand at the top, one goes below the "Not saved" notice.
      const notice = screen.querySelector('.unsaved:not([hidden])');
      if (notice) box.style.setProperty('--below', `${Math.round(notice.getBoundingClientRect().bottom)}px`);
      toasts.replaceChildren(box);
      toastTimer = setTimeout(hide, TOAST_MS[kind] || TOAST_MS.info);
    },

    confirm(texts) {
      return new Promise((resolve) => {
        let answered = null;
        const box = confirmBox(texts, (answer) => {
          if (answered === null) answered = answer; // closing takes a moment; a second tap changes nothing
          dialog.close();
        });
        const dialog = show(box.el, {
          focus: box.first,
          // Back is the safe answer. Closed as done, the button that was tapped counts; when a change
          // of screen closed it, none was, and nobody has agreed to anything.
          gone: (reason) => resolve(reason === 'done' && answered === true),
        });
      });
    },

    // `onClose` is told the reason too, so that a sheet with a Save button can tell it from Back.
    sheet({ label, content, onClose = () => {}, variant = 'sheet', anchor = null, testid }) {
      return show(sheetBox(label, content, variant, testid), { clear: variant === 'menu', anchor, gone: onClose });
    },
  };
}
