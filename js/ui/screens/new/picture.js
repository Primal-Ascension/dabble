/**
 * Where the picture of a new painting comes from, and what is made of it on the way: the whole photo
 * upright, the photo as it is framed, and the working images. Every answer is kept until the framing
 * changes, and a failure is forgotten, so that asking again tries again.
 */
import { workSize, levelById } from '../../../config.js';
import { checkNewPhoto, reopenPhoto } from './waiting.js';
import { during } from './words.js';

/** Level at whose working size the windows on the cards are cut. */
const WINDOW_LEVEL = 'easy';

/** Remember a promise until it fails. */
function keep(make) {
  let kept = null;
  return () => {
    if (!kept) {
      const mine = kept = make();
      mine.catch(() => { if (kept === mine) kept = null; });
    }
    return kept;
  };
}

/** @param {string} url @returns {Promise<HTMLImageElement>} once it can be drawn */
async function shown(url) {
  const img = new Image();
  img.src = url;
  try {
    await img.decode();
  } catch (cause) {
    // decode() can refuse a picture that still loads.
    if (!img.complete || !img.naturalWidth) throw Object.assign(new Error('The photo does not open', { cause }), { code: 'decode' });
  }
  return img;
}

/**
 * @param {Object} ctx
 * @param {Object} source from sourceOf in new.js; the title and level of a painting are written into it
 * @param {{onGone: (key: string) => void}} on `onGone` when an earlier painting, or its photo, is not
 *   there: with the text to say, after which nothing here answers any more
 */
export function createPicture(ctx, source, { onGone }) {
  const { intake } = ctx;
  const urls = new Map();
  let framing = { frame: source.frame || null, focus: source.focus || null };
  /** Made for one framing: its key, the framed photo and the image for the windows. */
  let made = null;
  let gone = false;

  function urlOf(blob) {
    // The first check of a photo runs on after the painter has left, and nobody would free its address.
    if (gone) throw new DOMException('The screen has been left', 'AbortError');
    if (!urls.has(blob)) urls.set(blob, URL.createObjectURL(blob));
    return urls.get(blob);
  }

  /** The whole photo, upright. For a painting that is the photo it was made from. */
  const opened = keep(async () => {
    if (source.kind === 'sample') {
      const work = await during('sample', intake.renderSample(source.id, WINDOW_LEVEL));
      const whole = workSize(levelById(ctx.config.PHOTO_LEVEL), work.sourceWidth, work.sourceHeight);
      return { ...whole, photo: work.photo, url: urlOf(work.photo), image: work.image, sourceWidth: work.sourceWidth, sourceHeight: work.sourceHeight };
    }
    if (source.kind === 'photo') {
      const draft = ctx.draft.get();
      const known = draft && draft.blob === source.blob;
      const framed = await during('photo', known ? reopenPhoto(ctx, source) : checkNewPhoto(ctx, source));
      const url = urlOf(framed.photo);
      await during('photo', shown(url));
      return { ...framed, url };
    }
    const saved = await during('store', (async () => (ctx.store || await ctx.reopenStore()).load(source.id))());
    if (!saved || !saved.photo) {
      onGone(saved ? 'new.noPhoto' : 'paint.gone');
      throw new DOMException('Nothing to paint again', 'AbortError');
    }
    source.title = saved.meta.title;
    source.level = saved.meta.level;
    const url = urlOf(saved.photo);
    const { naturalWidth: width, naturalHeight: height } = await during('photo', shown(url));
    return { photo: saved.photo, url, width, height, sourceWidth: width, sourceHeight: height };
  });

  /** The answers for the framing as it is now. A spot changes nothing about the pixels. */
  function current() {
    const { frame } = framing;
    const key = JSON.stringify(frame);
    if (made && made.key === key) return made;
    const framed = keep(async () => {
      const whole = await opened();
      if (!frame) return whole;
      const result = await during('photo', intake.framePhoto(source.kind === 'photo' ? source.blob : whole.photo, {
        frame, focus: framing.focus, source: source.source,
      }));
      return { ...result, url: urlOf(result.photo) };
    });
    const easyImage = keep(async () => {
      const from = await framed();
      return from.image || (await during('photo', intake.workImageFrom(from, WINDOW_LEVEL))).image;
    });
    made = { key, framed, easyImage };
    return made;
  }

  return {
    /** @returns {{frame: Object|null, focus: Object|null}} */
    get framing() { return framing; },
    /** Names the part of the photo that is in the frame. */
    get key() { return current().key; },

    /** Keep what was set at Frame; for the waiting photo also in the draft, so that it is found again. */
    setFraming(next) {
      framing = next;
      if (source.kind !== 'photo') return; // the draft may hold another photo
      const draft = ctx.draft.get();
      if (draft && draft.blob === source.blob) ctx.draft.set({ ...draft, ...next });
    },

    opened,
    /** @returns {Promise<Object>} a FramedPhoto with `url`, and the size of its easy working image */
    async framed() {
      const framed = await current().framed();
      return { ...framed, focus: framing.focus, easySize: workSize(levelById(WINDOW_LEVEL), framed.sourceWidth, framed.sourceHeight) };
    },
    /** @returns {Promise<Object>} the RGBAImage the windows are cut from */
    easyImage: () => current().easyImage(),

    /**
     * @param {string} levelId
     * @returns {Promise<Object>} a WorkImage for the engine
     */
    async workImage(levelId) {
      if (source.kind === 'sample') return during('sample', intake.renderSample(source.id, levelId));
      const { photo, sourceWidth, sourceHeight } = await current().framed();
      return during('photo', intake.workImageFrom({ photo, sourceWidth, sourceHeight, focus: framing.focus }, levelId));
    },

    destroy() {
      gone = true;
      for (const url of urls.values()) URL.revokeObjectURL(url);
      urls.clear();
    },
  };
}
