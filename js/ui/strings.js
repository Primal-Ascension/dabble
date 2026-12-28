/**
 * Every word a person reads, and the one place that formats numbers, times and dates.
 * The words come from the copy deck in routing/sops/screens.md, section 9.
 */
import { APP_NAME } from '../config.js';

/** Copied from the deck by routing/out/shell/copy-deck.mjs; change a text there, not here.
    tests/unit/ui-strings.test.mjs fails when the two differ. */
const DECK = {
  // deck:start
  'app.name': '{appName}',
  'common.back': 'Back',
  'common.cancel': 'Cancel',
  'common.close': 'Close',
  'common.retry': 'Try again',
  'common.toPaintings': 'See your paintings',
  'common.storageLow': 'Space is running low. Deleting a painting makes room.',
  'boot.error': "The app didn't start. Close it fully and open it again.",
  'update.text': 'A fresh version is ready. Tap to open it.',
  'update.busy': 'Opening the fresh version',
  'update.failed': "The fresh version didn't open. Nothing is lost. Try again in a moment.",
  'unsaved.text': "Not saved yet. We'll keep trying. Please keep the app open.",
  'unsaved.full': "Not saved yet. There's no space left. Please keep the app open.",
  'unsaved.only': 'Not saved yet. Free up space on your iPad, and keep the app open.',
  'unsaved.lost': 'Saving has stopped. Try again, or close the app fully and open it again.',
  'unsaved.lostNext': 'If that fails, restart the iPad. Pieces since the last save will be lost.',
  'unsaved.room': 'Make room',
  'unsaved.still': 'Still not saved.',
  'unsaved.saved': 'All saved now.',
  'reset.title': 'Start this painting again?',
  'reset.body': "We can't read what you've painted here. Starting again clears it for good.",
  'reset.ok': 'Start again',
  'reset.cancel': 'Not now',
  'home.title': 'What shall we paint?',
  'home.lead': "Pick a photo you love. We'll turn it into a painting you tap to life.",
  'home.camera': 'Take photo',
  'home.library': 'Choose photo',
  'home.samples': 'Or try one of ours',
  'home.gallery': 'Your paintings',
  'home.settings': 'Settings',
  'home.privacy': 'Your photos stay on this iPad.',
  'home.loading': 'Fetching your paintings',
  'home.empty.title': 'Nothing on the wall yet',
  'home.empty.body': 'Your first painting will hang right here.',
  'home.error.title': "Your paintings aren't showing",
  'home.draft': 'Your last photo is still here. Tap to paint it.',
  'home.draftDrop': 'Let this photo go',
  'home.continue': 'Continue',
  'home.continueAria': 'Continue {title}, {left} left',
  'home.testCopy': 'Test copy: paintings made here will not carry over.',
  'home.tabNote': 'These live in Safari, and Safari may clear them.',
  'dropPhoto.title': 'Let this photo go?',
  'dropPhoto.body': 'If you took it here, this may be the only copy.',
  'dropPhoto.ok': 'Let it go',
  'dropPhoto.cancel': 'Keep it',
  'card.status': '{level}, {left} left',
  'card.statusDone': '{level}, finished',
  'card.statusUnsaved': '{level}, not saved yet',
  'card.aria': '{title}. {level}, {percent} painted, {left} left',
  'card.ariaDone': '{title}. {level}, finished',
  'card.more': 'More for {title}',
  'card.open': 'Continue',
  'card.view': 'Look at it',
  'card.rename': 'Rename',
  'card.again': 'Paint it at another level',
  'card.delete': 'Delete',
  'rename.title': 'Give it a name',
  'rename.label': 'Name',
  'rename.save': 'Save',
  'delete.title': 'Delete {title}?',
  'delete.body': 'The painting and its photo will be gone from this app for good.',
  'delete.ok': 'Delete',
  'delete.cancel': 'Keep it',
  'delete.done': 'Gone. The wall has room again.',
  'new.aria': 'New painting',
  'frame.title': 'Frame your photo',
  'frame.windowAria': 'Your photo in its frame',
  'frame.help': 'Drag and pinch until it looks right. Close in on faces.',
  'frame.turn': 'Turn',
  'frame.reset': 'Reset',
  'frame.sharp': 'Keep this sharp',
  'frame.sharpHelp': 'Drag the circle over a face or a pet. It gets more of the pieces.',
  'frame.spotAria': 'The part to keep sharp',
  'frame.spotSize': 'Size of the circle',
  'frame.next': 'Pick a level',
  'new.title': 'How many pieces?',
  'new.lead': "Each window shows your photo at that level's real piece size.",
  'new.photoAlt': 'The photo you picked',
  'new.change': 'Change photo',
  'new.lastTime': 'Last time',
  'new.suggested': 'Try this one',
  'new.noPhoto': "That painting's photo is missing, so it can't be painted again.",
  'level.pieces': 'About {pieces} pieces',
  'level.colours': '{colours} colors',
  'level.aria': '{level}. About {pieces} pieces, {colours} colors, {time}',
  'gen.title': 'Making your painting',
  'gen.stage.prepare': 'Having a good look at your photo',
  'gen.stage.segment': 'Finding the shapes',
  'gen.stage.trace': 'Drawing the lines',
  'gen.stage.simplify': 'Smoothing the wobbly edges',
  'gen.stage.labels': 'Counting out the numbers',
  'gen.stage.look': 'Setting out the paints',
  'gen.slow': 'Still working on it. Big pictures take longer.',
  'gen.otherLevel': 'Pick another level',
  'gen.error.title': "That didn't work",
  'gen.error.engine': "We couldn't turn this one into a painting. Try again, or pick another level.",
  'gen.error.memory': 'Your iPad ran out of room. Close some apps, or pick an easier level.',
  'gen.error.stuck': 'This is taking far too long. Try again, or pick an easier level.',
  'look.title': "Here's your painting",
  'look.finishedAlt': "How it looks when you're done",
  'look.linesAlt': 'What you start with',
  'look.facts': '{level}. {pieces} pieces, {colours} colors, {time}',
  'look.photoUnsaved': "Your photo isn't saved yet either. Closing the app would lose it.",
  'look.install': 'This painting will stay in Safari, and Safari may clear it.',
  'look.start': 'Start painting',
  'look.starting': 'Fetching your brushes',
  'look.level': 'Try another level',
  'look.reframe': 'Change framing',
  'paint.aria': 'Painting {title}',
  'paint.canvas': '{title}, {percent} painted',
  'paint.percent': '{percent}',
  'paint.left': '{left} left',
  'paint.lastOne': 'Last one',
  'paint.progressAria': '{percent} painted, {left} pieces left',
  'paint.progressAria.one': '{percent} painted, 1 piece left',
  'paint.hint': 'Show me the next piece',
  'paint.hintHere': "It's the one in the ring.",
  'paint.fit': 'See the whole picture',
  'paint.peek': 'Hold to see the photo',
  'paint.peekHelp': 'Keep holding to see the photo.',
  'paint.soundOn': 'Sound is on',
  'paint.soundOff': 'Sound is off',
  'paint.wrong': "That's a {n}",
  'paint.picked': 'Painting with {n}',
  'paint.offer': 'No {n} in view. Paint {k} instead?',
  'paint.speed': '{fps} fps · longest {longest} ms · redraw {redraw} ms',
  'paint.gone': "That painting isn't here anymore.",
  'paint.broken': "This painting is damaged and won't open.",
  'palette.aria': 'Colors',
  'swatch.left': '{left} left',
  'swatch.aria': 'Color {n}, {left} left',
  'swatch.ariaInView': 'Color {n}, {left} left, some in view',
  'swatch.ariaDone': 'Color {n}, finished',
  'swatch.doneToast': 'Color {n} is done.',
  'finder.aria': '{left} more this way',
  'tip.swipe': 'Tap a lit-up piece, or slide across a few to paint them.',
  'tip.move': 'Use two fingers to move and zoom.',
  'tip.hold': 'Hold a piece to pick its color.',
  'done.title': 'You painted that!',
  'done.name': '{title}, {level}',
  'done.pictureAlt': 'Your finished painting, {title}',
  'done.photoAlt': 'The photo it came from',
  'done.statsAria': 'About this painting',
  'done.pieces': 'pieces',
  'done.colours': 'colors',
  'done.time': 'painting time',
  'time.under': 'Under a minute',
  'time.min': '{m} min',
  'time.hour': '{h} h {m} min',
  'done.factClean': 'Not one wrong tap. Steady hands.',
  'done.strip': 'Every color you used, by how much you used it.',
  'done.save': 'Save or share',
  'done.saveHelp': 'Pick Save Image to keep it in Photos.',
  'done.saveWait': 'Letting the paint dry',
  'done.saveFailed': "The picture couldn't be made just now. Close other apps and try again.",
  'done.shared': 'Done.',
  'done.replay': 'Watch it again',
  'done.replayStop': 'Skip to the end',
  'done.compare': 'Hold to compare',
  'done.next': 'Try it on {level}',
  'done.again': 'Paint it again',
  'save.title': 'Keep your painting',
  'save.help': 'Press and hold, then Save to Photos.',
  'settings.title': 'Settings',
  'settings.sound': 'Sound',
  'settings.soundNote': 'Silent mode on your iPad also mutes it.',
  'settings.speed': 'Show speed',
  'settings.speedNote': 'A small line of numbers while you paint.',
  'settings.count': '{n} paintings',
  'settings.count.one': '1 painting',
  'settings.none': 'No paintings yet',
  'settings.offline': 'Works without the internet.',
  'settings.online': 'Needs your home Wi-Fi to open.',
  'settings.install': 'Add to Home Screen',
  'settings.privacy': 'Your photos never leave this iPad. No account, no ads.',
  'settings.tidy': 'Choose what to delete',
  'settings.deleteAll': 'Delete all paintings',
  'settings.version': '{appName} {version}',
  'deleteAll.title': 'Delete all {n} paintings?',
  'deleteAll.title.one': 'Delete your only painting?',
  'deleteAll.body': 'Every painting and its photo will be gone from this app for good.',
  'deleteAll.body.one': 'It and its photo will be gone from this app for good.',
  'deleteAll.ok': 'Delete all paintings',
  'deleteAll.ok.one': 'Delete it',
  'deleteAll.cancel': 'Keep them',
  'deleteAll.cancel.one': 'Keep it',
  'deleteAll.done': 'All clear. A blank wall.',
  'install.title': 'Put {appName} on your Home Screen first',
  'install.why': 'Paintings made here stay in Safari, and Safari may clear them.',
  'install.steps': 'Tap Share in Safari, then Add to Home Screen.',
  'install.warning': "The paintings you already have here won't move across.",
  'install.later': 'Not now',
  'error.photo.decode': "That file isn't a picture we can open. Try another photo.",
  'error.photo.tooSmall': 'That picture is too tiny to paint. Pick a bigger one.',
  'error.photo.memory': 'Your iPad ran out of room for that picture. Close some apps and try again.',
  'error.photo.black': 'The camera sent a black picture. Take one with the Camera app, then choose it here.',
  'error.sample.decode': "That picture didn't load. Please try again.",
  'error.store.quota': "There's no space left. Delete a painting or free up space on your iPad. Then try again.",
  'error.store.unavailable': "We can't open your paintings. Use one normal window, not a private one, and try again.",
  'error.store.unavailableNext': 'If that fails, close the app fully and open it again. Then try restarting the iPad.',
  'error.store.lost': 'Your paintings stopped answering. Try again, or close the app fully and open it again.',
  'error.store.lostNext': "If that doesn't help, restart the iPad.",
  'error.store.io': "That didn't work. Try again. If it keeps failing, close the app and open it again.",
  // deck:end
};

const TEXTS = DECK;

/** All keys, for tests. */
export const KEYS = Object.freeze(Object.keys(TEXTS));

/**
 * A text by its key.
 *
 * Numbers among the values get thousands separators; anything else goes in as it is. When a key has
 * a `.one` form it is used by itself if the count, `n` or else `left`, is 1. `{appName}` is always
 * known.
 * @param {string} key
 * @param {Object<string, string|number>} [values]
 * @returns {string} the key itself, with an error on the console, when there is no such text
 */
export function t(key, values = {}) {
  const count = values.n !== undefined ? values.n : values.left;
  const text = (String(count) === '1' && TEXTS[`${key}.one`]) || TEXTS[key];
  if (text === undefined) {
    console.error(`No text for "${key}"`);
    return key;
  }
  return text.replace(/\{(\w+)\}/g, (whole, name) => {
    const value = name === 'appName' ? APP_NAME : values[name];
    if (value === undefined) {
      console.error(`"${key}" needs a value for ${name}`);
      return whole;
    }
    return typeof value === 'number' ? format.count(value) : String(value);
  });
}

let dayAndMonth = null;

export const format = {
  /** @param {number} n @returns {string} 10,000 */
  count: (n) => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ','),

  /**
   * Rounded down, so that 100% appears only when nothing is left.
   * @param {number} part
   * @param {number} whole
   * @param {number} [decimals=0]
   * @returns {string} 68% or 99.9%
   */
  percent(part, whole, decimals = 0) {
    if (!(whole > 0)) return '0%';
    if (part >= whole) return '100%';
    const steps = 10 ** decimals;
    // Multiplied before divided: with whole numbers the only rounding left is the one we want.
    const share = Math.floor((part * 100 * steps) / whole) / steps;
    return `${Math.max(0, share).toFixed(decimals)}%`;
  },

  /** @param {number} ms @returns {string} "Under a minute", "47 min" or "2 h 5 min" */
  duration(ms) {
    const minutes = Math.floor(ms / 60000);
    if (minutes < 1) return t('time.under');
    if (minutes < 60) return t('time.min', { m: minutes });
    return t('time.hour', { h: Math.floor(minutes / 60), m: minutes % 60 });
  },

  /**
   * Day and month the way this iPad writes them, for the title of a new painting.
   * @param {number} ms
   * @returns {string}
   */
  date(ms) {
    dayAndMonth = dayAndMonth || new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'long' });
    return dayAndMonth.format(new Date(ms));
  },
};
