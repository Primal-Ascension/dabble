/**
 * The waiting photo (screens.md 8.1): a new photo waits, in memory and in the store's draft slot, until
 * it is a painting, because it may be the only copy. What is kept here outlives the screen: a check
 * runs on after the painter has left, and its outcome decides.
 */

/** How storing each photo went: 'saving', 'saved' or 'failed'. A photo read back from the slot has no entry. */
const stored = new WeakMap();
/** Checks are numbered as the photos were picked, so that a slow one never replaces a later photo. */
let picks = 0;
let kept = 0;

/** Put the original file into the draft slot. Nobody is told when that fails: it is still in memory. */
function store(ctx, blob, title) {
  stored.set(blob, 'saving');
  const saving = ctx.store ? ctx.store.saveDraft(blob, { name: title }) : Promise.reject(ctx.storeError || new Error('no store'));
  saving.then(() => stored.set(blob, 'saved'), (error) => {
    stored.set(blob, 'failed');
    console.warn('The waiting photo was not stored', error);
  });
}

/**
 * The first check of a photo that was just picked. If it is good, or only too large for the memory
 * there is right now, it becomes the waiting photo.
 * @param {Object} ctx
 * @param {{blob: Blob, title: string, source: 'camera'|'library'}} photo
 * @returns {Promise<Object>} the FramedPhoto of the whole photo; rejects as framePhoto does
 */
export async function checkNewPhoto(ctx, { blob, title, source }) {
  const pick = ++picks;
  const keep = () => {
    if (pick < kept) return;
    kept = pick;
    ctx.draft.set({ kind: 'photo', blob, title, source, frame: null, focus: null });
    store(ctx, blob, title);
  };
  try {
    const framed = await ctx.intake.framePhoto(blob, { source });
    keep();
    return framed;
  } catch (error) {
    if (error && error.code === 'memory') keep();
    throw error;
  }
}

/**
 * Open the waiting photo again. If it could not be stored before, that is tried once more.
 * @param {Object} ctx
 * @param {{blob: Blob, title: string, source: 'camera'|'library'}} draft
 * @returns {Promise<Object>} as checkNewPhoto
 */
export function reopenPhoto(ctx, { blob, title, source }) {
  if (stored.get(blob) === 'failed') store(ctx, blob, title);
  return ctx.intake.framePhoto(blob, { source });
}

/** @param {Blob} blob @returns {boolean} true when closing the app would lose the photo */
export const onlyInMemory = (blob) => stored.has(blob) && stored.get(blob) !== 'saved';

/**
 * The photo is a painting now: it need not wait any longer. Another photo that has come in the
 * meantime stays.
 * @param {Object} ctx
 * @param {Blob} blob
 */
export function letGo(ctx, blob) {
  const draft = ctx.draft.get();
  if (!draft || draft.blob !== blob) return;
  ctx.draft.clear();
  if (ctx.store) ctx.store.clearDraft().catch((error) => console.warn('The draft slot was not emptied', error));
}
