/**
 * Tells when the page goes out of sight and comes back. The browser may announce either one twice,
 * by `visibilitychange` and by `pagehide` or `pageshow`; each is passed on once.
 * @param {{onHide: () => void, onShow: () => void}} handlers
 * @param {Document} [doc]
 */
export function watchPage({ onHide, onShow }, doc = document) {
  let away = false;
  const hide = () => {
    if (away) return;
    away = true;
    onHide();
  };
  const show = () => {
    if (!away || doc.visibilityState === 'hidden') return;
    away = false;
    onShow();
  };
  doc.addEventListener('visibilitychange', () => (doc.visibilityState === 'hidden' ? hide() : show()));
  doc.defaultView.addEventListener('pagehide', hide);
  doc.defaultView.addEventListener('pageshow', show);
}
