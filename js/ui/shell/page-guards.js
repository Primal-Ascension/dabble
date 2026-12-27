/**
 * Stops the page itself from zooming and bouncing (SPEC section 2). css/base.css holds the other
 * half: touch-action, overscroll-behavior, and a root that is fixed and cut off. Also lets buttons
 * show that they are pressed.
 * @param {Document} [doc]
 */
export function guardPage(doc = document) {
  const stop = (event) => event.preventDefault();
  // Safari's own pinch events. Without `passive: false` it may ignore preventDefault.
  for (const type of ['gesturestart', 'gesturechange']) doc.addEventListener(type, stop, { passive: false });
  // Safari on the iPad shows `:active`, the button that gives way under the finger, only on a page that
  // listens for touches. Passive, so that scrolling never waits for it.
  doc.addEventListener('touchstart', () => {}, { passive: true });
  // The iPad pushes the page up for its keyboard and does not always put it back.
  doc.addEventListener('focusout', () => doc.defaultView.scrollTo(0, 0));
}
