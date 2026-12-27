/**
 * Device probe: finds out what the user's iPad can do and packs it into one
 * short code to read back. Stands alone on purpose, so a broken app module can
 * never stop it.
 *
 * This one file plays three parts:
 *   in probe.html      runs the checks
 *   in a module worker answers the "module worker" check
 *   in Node            tools/decode-probe.mjs and the tests use the code format
 */

// --- result code ------------------------------------------------------------

/** Checks with a status in the code, in code order. Changing this list or FIELDS needs a new CODE_VERSION. */
export const CHECKS = Object.freeze(['secure', 'sw', 'cache', 'estimate', 'persist', 'idb', 'worker', 'offscreen',
  'bitmap', 'canvas', 'four', 'draw', 'camera', 'library', 'share', 'sound', 'pen', 'pinch']);

/** Status numbers in the code. "No answer" is shown on the page as Does not work. */
export const STATUS = Object.freeze({ untested: 0, works: 1, fails: 2, noAnswer: 3 });

/** Canvas sizes tried, smallest first. The code holds how many steps passed. */
export const AREA_STEPS = Object.freeze([[2048, 2048], [2896, 2896], [3500, 3500], [4096, 4096]]);
export const SIDE_STEPS = Object.freeze([[4096, 1024], [5120, 1024], [6144, 1024], [8192, 1024], [8192, 2048]]);

/** Upper limits in ms of the photo decode-time classes 1 to 6; class 7 is slower, class 0 is not measured. */
export const DECODE_CLASSES = Object.freeze([250, 500, 1000, 2000, 4000, 8000]);

/** Milliseconds per step of the two drawing times in the code. */
export const FIRST_UNIT = 5;
export const PAN_UNIT = 2;

/** A first drawing slower than this is stopped and judged from the part that was done. */
export const SLOW_DRAW_MS = 4000;
const BATCH = 500;

export const CODE_VERSION = 1;

/** Field name and size in bits, in code order. */
export const FIELDS = Object.freeze([
  ...CHECKS.map((key) => [key, 2]),
  ['mode', 2], ['width', 11], ['height', 11], ['ratio', 2], ['top', 6], ['bottom', 5],
  ['major', 5], ['minor', 4], ['estimated', 1],
  ['first', 10], ['pan', 9], ['area', 3], ['side', 3], ['alive', 3],
  ['cameraMp', 6], ['cameraType', 2], ['cameraUp', 2], ['cameraTime', 3],
  ['libraryMp', 6], ['libraryType', 2], ['libraryUp', 2], ['libraryTime', 3],
  ['penSeen', 1], ['touchSeen', 1], ['pressureSeen', 1], ['touchDuringPen', 1],
  ['quota', 5],
]);

// No I, L, O or U: they are misread, or misheard, as other characters.
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const PAYLOAD_SYMBOLS = 30; // 4 version bits + 146 field bits
const CHECK_PRIME = 1021;

/** Two symbols that catch any single wrong character and any two swapped neighbours. */
function checkSymbols(symbols) {
  let sum = 7;
  for (const symbol of symbols) sum = (sum * 37 + ALPHABET.indexOf(symbol) + 1) % CHECK_PRIME;
  return ALPHABET[sum >> 5] + ALPHABET[sum & 31];
}

/**
 * Pack whole numbers into the result code. Missing values count as 0 and
 * values too large for their field become its largest value.
 * @param {Record<string, number>} fields
 * @returns {string} 39 characters: eight groups of four
 */
export function packCode(fields) {
  const bits = (value, size) => {
    const whole = Math.max(0, Math.min(2 ** size - 1, Math.round(Number(value) || 0)));
    return whole.toString(2).padStart(size, '0');
  };
  const stream = bits(CODE_VERSION, 4) + FIELDS.map(([name, size]) => bits(fields[name], size)).join('');
  const symbols = stream.match(/.{5}/g).map((five) => ALPHABET[parseInt(five, 2)]).join('');
  return (symbols + checkSymbols(symbols)).match(/.{4}/g).join('-');
}

/**
 * Read a result code. Forgives lower case, missing or extra dashes and spaces,
 * and O for 0, I or L for 1.
 * @param {string} code
 * @returns {Record<string, number>}
 * @throws {Error} with a message for the person who typed it
 */
export function unpackCode(code) {
  const symbols = String(code).toUpperCase().replace(/[^0-9A-Z]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
  if (symbols.length !== PAYLOAD_SYMBOLS + 2) {
    throw new Error(`A code has ${PAYLOAD_SYMBOLS + 2} letters and digits; this one has ${symbols.length}.`);
  }
  if (symbols.includes('U')) throw new Error('A code never has the letter U in it. It may be a V.');
  const payload = symbols.slice(0, PAYLOAD_SYMBOLS);
  if (checkSymbols(payload) !== symbols.slice(PAYLOAD_SYMBOLS)) {
    throw new Error('This code has a typing mistake in it. Compare it with the page again.');
  }
  const stream = [...payload].map((s) => ALPHABET.indexOf(s).toString(2).padStart(5, '0')).join('');
  const version = parseInt(stream.slice(0, 4), 2);
  if (version !== CODE_VERSION) throw new Error(`This code is version ${version}; this tool reads version ${CODE_VERSION}.`);
  const fields = {};
  let at = 4;
  for (const [name, size] of FIELDS) {
    fields[name] = parseInt(stream.slice(at, at + size), 2);
    at += size;
  }
  return fields;
}

// --- worker part ------------------------------------------------------------

if (typeof WorkerGlobalScope !== 'undefined' && self instanceof WorkerGlobalScope) {
  // Sends the buffer back so the check covers transfers in both directions.
  self.onmessage = (event) => self.postMessage(event.data, [event.data]);
} else if (typeof document !== 'undefined') {
  startPage();
}

// --- page part --------------------------------------------------------------

function startPage() {
  const WORDS = { works: 'Works', fails: 'Does not work', tap: 'Tap to test', running: 'Testing' };
  const TAP_KEYS = ['camera', 'library', 'share', 'sound', 'pen', 'pinch'];
  const SAVED = 'dabble-probe';
  const NEEDS_HTTPS = window.isSecureContext ? '' : ' It needs an https address.';

  const $ = (selector, root = document) => root.querySelector(selector);
  const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const plural = (n, word, many = `${word}s`) => `${n} ${n === 1 ? word : many}`;

  /** Whole numbers for the code, named as in FIELDS. */
  let numbers = {};
  /** What the page shows: key -> {name, word, value}. */
  const lines = new Map();
  let autoDone = false;

  class NoAnswer extends Error {}
  const need = (ok, message) => { if (!ok) throw new Error(message); };

  /** Run work(job) but stop waiting after ms. job.expired tells late work to give up. */
  function withLimit(ms, work) {
    const job = { expired: false };
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        job.expired = true;
        reject(new NoAnswer(`No answer within ${ms / 1000} seconds.`));
      }, ms);
      Promise.resolve(job).then(work).then(resolve, reject).finally(() => clearTimeout(timer));
    });
  }

  function reason(error) {
    if (error instanceof NoAnswer) return error.message;
    const text = (error && error.message) || String(error);
    return error && error.name && error.name !== 'Error' ? `${error.name}: ${text}` : text;
  }

  // --- showing results

  function addLine(key, name, parent) {
    const row = document.createElement(parent.matches('ul') ? 'li' : 'div');
    row.className = 'row';
    row.dataset.line = key;
    for (const part of ['name', 'word', 'value']) {
      const cell = document.createElement('span');
      cell.className = part;
      row.append(cell);
    }
    $('.name', row).textContent = name;
    parent.append(row);
    lines.set(key, { name, word: '', value: '', row });
  }

  function setLine(key, word, value = '', status = STATUS[word] || STATUS.untested) {
    const line = lines.get(key);
    Object.assign(line, { word, value });
    const cell = $('.word', line.row);
    cell.textContent = WORDS[word];
    cell.dataset.word = word;
    $('.value', line.row).textContent = value;
    if (CHECKS.includes(key)) numbers[key] = status;
    showResult();
  }

  function failLine(key, error) {
    setLine(key, 'fails', reason(error), error instanceof NoAnswer ? STATUS.noAnswer : STATUS.fails);
  }

  function reportText(code) {
    const rows = [...lines.values()].map((l) => `${l.name}: ${WORDS[l.word]}${l.value ? `. ${l.value}` : ''}`);
    return [`Dabble iPad test, code ${code}`, ...rows, `Browser text: ${navigator.userAgent}`].join('\n');
  }

  function showResult() {
    if (!autoDone) return;
    const code = packCode(numbers);
    $('#code').hidden = false;
    $('#code').replaceChildren(...codeParts(code));
    $('#report').textContent = reportText(code);
    const left = TAP_KEYS.filter((key) => lines.get(key).word === 'tap').length;
    $('#code-note').textContent = left
      ? `${plural(left, 'check')} in part 2 still to do. The code changes after each one, so read it out last.`
      : 'All checks are done. Read this code out, or copy everything and paste it into a message.';
  }

  /** One span per group, so a line only ever breaks after a dash. */
  function codeParts(code) {
    const groups = code.split('-');
    return groups.map((group, i) => {
      const span = document.createElement('span');
      span.textContent = i < groups.length - 1 ? `${group}-` : group;
      return span;
    });
  }

  // --- automatic checks: each returns the text to show, or throws

  function checkMode() {
    const shown = (mode) => matchMedia(`(display-mode: ${mode})`).matches;
    if (navigator.standalone === true || shown('standalone')) numbers.mode = 2;
    else numbers.mode = shown('fullscreen') ? 3 : 1;
    return ['', 'A browser tab', 'A home-screen app', 'A full-screen page'][numbers.mode];
  }

  function checkScreen() {
    const ratio = window.devicePixelRatio || 1;
    numbers.width = window.innerWidth;
    numbers.height = window.innerHeight;
    numbers.ratio = [1, 2, 3].includes(ratio) ? ratio : 0;
    const way = window.innerWidth > window.innerHeight ? 'sideways' : 'upright';
    return `${window.innerWidth} by ${window.innerHeight} points, held ${way}, pixel ratio ${ratio}`;
  }

  function checkEdges() {
    const ruler = document.createElement('div');
    ruler.style.cssText = 'position:fixed;visibility:hidden;padding:env(safe-area-inset-top) env(safe-area-inset-right) '
      + 'env(safe-area-inset-bottom) env(safe-area-inset-left)';
    document.body.append(ruler);
    const style = getComputedStyle(ruler);
    const [top, right, bottom, left] = ['Top', 'Right', 'Bottom', 'Left'].map((s) => Math.round(parseFloat(style[`padding${s}`]) || 0));
    ruler.remove();
    Object.assign(numbers, { top, bottom });
    return `Top ${top}, right ${right}, bottom ${bottom}, left ${left} points`;
  }

  /** Lowest Safari version that has everything this one has. */
  function versionFromFeatures() {
    const css = (rule) => Boolean(window.CSS && CSS.supports && CSS.supports(rule));
    const found = [
      [26, 0, () => css('anchor-name: --a')],
      [18, 4, () => typeof Iterator === 'function' && 'map' in Iterator.prototype],
      [18, 0, () => 'startViewTransition' in document],
      [17, 4, () => 'groupBy' in Object],
      [17, 0, () => 'union' in Set.prototype],
      [16, 4, () => typeof OffscreenCanvas === 'function'],
      [16, 0, () => css('container-type: inline-size')],
    ].find(([, , has]) => has());
    return found ? found.slice(0, 2) : [15, 0];
  }

  function checkVersion() {
    const agent = navigator.userAgent;
    need(/AppleWebKit/.test(agent) && !/Chrome\/|Chromium|Edg\/|Android/.test(agent), 'This is not Safari, so there is no iPadOS version to read.');
    const stated = agent.match(/Version\/(\d+)\.(\d+)/);
    if (stated) {
      Object.assign(numbers, { major: Number(stated[1]), minor: Number(stated[2]), estimated: 0 });
      return `Safari ${stated[1]}.${stated[2]}, so iPadOS ${stated[1]}.${stated[2]} or close to it`;
    }
    // Home-screen apps leave the version out, and newer systems freeze the one in "CPU OS".
    const [major, minor] = versionFromFeatures();
    Object.assign(numbers, { major, minor, estimated: 1 });
    need(major >= 16, 'Older than iPadOS 16, which is the oldest the app supports.');
    return `Not stated here. Its features say iPadOS ${major}.${minor} or newer`;
  }

  function checkSecure() {
    need(window.isSecureContext, `This address starts with ${location.protocol}//. Offline use, sharing and protected storage need https.`);
    return `Address starts with ${location.protocol}//`;
  }

  async function checkServiceWorker() {
    need('serviceWorker' in navigator, `Not available.${NEEDS_HTTPS}`);
    const found = await navigator.serviceWorker.getRegistrations();
    return `Available, ${plural(found.length, 'copy', 'copies')} installed now`;
  }

  async function checkCache() {
    need('caches' in window, `Not available.${NEEDS_HTTPS}`);
    const name = 'dabble-probe-throwaway';
    try {
      const cache = await caches.open(name);
      await cache.put('probe-cache-test', new Response('dabble'));
      const back = await cache.match('probe-cache-test');
      need(back && await back.text() === 'dabble', 'A stored file did not come back.');
    } finally {
      await caches.delete(name);
    }
    return 'Stored a file and read it back';
  }

  async function checkEstimate() {
    need(navigator.storage && navigator.storage.estimate, `Not available.${NEEDS_HTTPS}`);
    const { quota = 0, usage = 0 } = await navigator.storage.estimate();
    need(quota > 0, 'The iPad gave no figure.');
    const mb = quota / 2 ** 20;
    numbers.quota = Math.max(1, Math.floor(Math.log2(Math.max(1, mb))) + 1);
    const size = mb >= 1024 ? `${(mb / 1024).toFixed(1)} GB` : `${Math.round(mb)} MB`;
    return `Up to ${size} allowed, ${(usage / 2 ** 20).toFixed(1)} MB used`;
  }

  async function checkPersist() {
    need(navigator.storage && navigator.storage.persist, `Not available.${NEEDS_HTTPS}`);
    need(await navigator.storage.persist(), 'The iPad said no, so it may clear paintings that are not opened for a while.');
    return 'The iPad promised not to clear it';
  }

  async function checkDatabase() {
    need(window.indexedDB, 'Not available.');
    const name = 'dabble-probe-throwaway';
    const answer = (request, event = 'success') => new Promise((resolve, reject) => {
      request[`on${event}`] = () => resolve(request.result);
      request.onerror = request.onabort = () => reject(request.error || new Error('The database stopped.'));
    });
    await answer(indexedDB.deleteDatabase(name)); // left over if an earlier run was cut short
    const opening = indexedDB.open(name, 1);
    opening.onupgradeneeded = () => opening.result.createObjectStore('bytes');
    const db = await answer(opening);
    try {
      // An ArrayBuffer, never a Blob: reading a stored Blob crashed Safari 18.4 (ruling X1).
      const sent = new Uint32Array(2 ** 19).map((_, i) => Math.imul(i, 2654435761));
      const start = performance.now();
      const write = db.transaction('bytes', 'readwrite');
      write.objectStore('bytes').put(sent.buffer, 'test');
      await answer(write, 'complete');
      const middle = performance.now();
      const back = await answer(db.transaction('bytes').objectStore('bytes').get('test'));
      const end = performance.now();
      need(back instanceof ArrayBuffer && back.byteLength === sent.byteLength, 'The data came back in another shape.');
      const got = new Uint32Array(back);
      need(sent.every((v, i) => v === got[i]), 'The data came back changed.');
      return `Written in ${Math.round(middle - start)} ms, read back in ${Math.round(end - middle)} ms`;
    } finally {
      db.close();
      await answer(indexedDB.deleteDatabase(name));
    }
  }

  async function checkWorker() {
    need(typeof Worker === 'function', 'Not available.');
    const worker = new Worker(new URL(import.meta.url), { type: 'module' });
    try {
      const start = performance.now();
      await withLimit(10000, () => new Promise((resolve, reject) => {
        worker.onmessage = (event) => (event.data.byteLength === 2 ** 20 ? resolve() : reject(new Error('Wrong answer.')));
        worker.onerror = (event) => reject(new Error(event.message || 'The worker did not load.'));
        const buffer = new ArrayBuffer(2 ** 20);
        worker.postMessage(buffer, [buffer]);
      }));
      return `Started and answered in ${Math.round(performance.now() - start)} ms`;
    } finally {
      worker.terminate();
    }
  }

  function newCanvas(width, height) {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    return canvas;
  }

  /** Safari keeps canvas memory until the size is set to nothing. */
  function release(canvas) {
    canvas.width = canvas.height = 0;
  }

  function fillWhole(canvas, colour) {
    const ctx = canvas.getContext('2d');
    need(ctx, 'No drawing surface was given.');
    ctx.fillStyle = `rgb(${colour.join()})`;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }

  /** True when the far corner really holds the colour: a too-large canvas is created but stays blank. */
  function cornerHolds(canvas, colour) {
    const pixel = canvas.getContext('2d').getImageData(canvas.width - 1, canvas.height - 1, 1, 1).data;
    return colour.every((v, i) => Math.abs(pixel[i] - v) < 3) && pixel[3] === 255;
  }

  function sizeDraws([width, height]) {
    const colour = [200, 60, 120];
    let canvas;
    try {
      canvas = newCanvas(width, height);
      fillWhole(canvas, colour);
      return canvas.width === width && canvas.height === height && cornerHolds(canvas, colour);
    } catch (error) {
      return false;
    } finally {
      if (canvas) release(canvas);
    }
  }

  async function checkLargestCanvas(job) {
    const climb = async (steps, field) => {
      numbers[field] = 0;
      for (const step of steps) {
        if (job.expired || !sizeDraws(step)) break;
        numbers[field] += 1;
        await pause(30);
      }
      return numbers[field] ? steps[numbers[field] - 1] : null;
    };
    const area = await climb(AREA_STEPS, 'area');
    const side = await climb(SIDE_STEPS, 'side');
    const say = (size) => (size ? `${size[0]} by ${size[1]} (${(size[0] * size[1] / 1e6).toFixed(1)} megapixels)` : 'none');
    const text = `Largest square drawn ${say(area)}. Longest strip drawn ${say(side)}`;
    need(numbers.area === AREA_STEPS.length, `${text}. The app plans for 4096 by 4096.`);
    return text;
  }

  async function checkFourCanvases(job) {
    const colours = [[220, 40, 40], [40, 200, 80], [50, 90, 230], [240, 200, 30]];
    const made = [];
    try {
      for (const colour of colours) {
        if (job.expired) return '';
        const canvas = newCanvas(2000, 2000);
        made.push(canvas);
        try { fillWhole(canvas, colour); } catch (error) { /* counted as lost below */ }
        await pause(30);
      }
      // Read only once all four exist: the question is whether they live together.
      numbers.alive = made.filter((canvas, i) => {
        try { return cornerHolds(canvas, colours[i]); } catch (error) { return false; }
      }).length;
    } finally {
      made.forEach(release);
    }
    need(numbers.alive === 4, `Only ${numbers.alive} of 4 kept their picture.`);
    return 'All 4 kept their picture (4 megapixels each)';
  }

  /** 10,000 closed curved shapes, the same on every device. */
  function randomShapes(width, height) {
    let seed = 20251225;
    const random = () => { // mulberry32
      seed = (seed + 0x6D2B79F5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
    };
    const size = Math.sqrt(width * height / 10000);
    return Array.from({ length: 10000 }, () => {
      const [x, y, count] = [random() * width, random() * height, 10 + Math.floor(random() * 10)];
      const points = Array.from({ length: count }, (_, i) => {
        const angle = (i / count) * 2 * Math.PI;
        const radius = size * (0.45 + random() * 0.45);
        return [x + Math.cos(angle) * radius, y + Math.sin(angle) * radius];
      });
      const middle = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      const path = new Path2D();
      path.moveTo(...middle(points[count - 1], points[0]));
      points.forEach((point, i) => path.quadraticCurveTo(...point, ...middle(point, points[(i + 1) % count])));
      path.closePath();
      return { path, colour: `hsl(${Math.floor(random() * 360)} 65% ${35 + Math.floor(random() * 40)}%)` };
    });
  }

  async function checkDrawing(job) {
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    // The spec's ceiling is 4096 per side; no iPad reaches it, a desktop window might.
    const canvas = newCanvas(Math.min(4096, Math.round(window.innerWidth * ratio)), Math.min(4096, Math.round(window.innerHeight * ratio)));
    try {
      const ctx = canvas.getContext('2d');
      need(ctx, 'No drawing surface was given.');
      const shapes = randomShapes(canvas.width, canvas.height);
      // Drawing is only queued until a pixel is read. A read per batch makes the
      // timing honest and keeps the queue short: the WebKit on our test PC sometimes
      // stalled for 15 seconds, or for good, when all 10,000 waited at once.
      const finish = () => ctx.getImageData(canvas.width >> 1, canvas.height >> 1, 1, 1).data[3] === 255;
      /** Draws everything, or stops after limit ms. Returns the number of shapes drawn. */
      const draw = (dx, dy, limit = Infinity) => {
        const start = performance.now();
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.fillStyle = '#fffdf8';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.setTransform(1, 0, 0, 1, dx, dy);
        ctx.strokeStyle = '#626978';
        ctx.lineWidth = 1.5;
        for (let i = 0; i < shapes.length; i += 1) {
          ctx.fillStyle = shapes[i].colour;
          ctx.fill(shapes[i].path);
          ctx.stroke(shapes[i].path);
          if (i % BATCH < BATCH - 1) continue;
          finish();
          if (performance.now() - start > limit) return i + 1;
        }
        return shapes.length;
      };

      await pause(50);
      let start = performance.now();
      const drawn = draw(0, 0, SLOW_DRAW_MS);
      need(finish(), 'The drawing stayed blank.');
      const first = (performance.now() - start) * shapes.length / drawn;
      numbers.first = Math.max(1, Math.round(first / FIRST_UNIT));
      showDrawing(canvas);
      if (drawn < shapes.length) {
        return `Too slow to finish: about ${(first / 1000).toFixed(1)} seconds for all, judged from the first ${drawn}.`;
      }
      await pause(50);
      if (job.expired) return '';

      let count = 0;
      start = performance.now();
      while (count < 10 && performance.now() - start < SLOW_DRAW_MS) {
        count += 1;
        draw(count * 6, count * 4);
      }
      need(finish(), 'The drawing went blank while moving.');
      const pan = (performance.now() - start) / count;
      numbers.pan = Math.max(1, Math.round(pan / PAN_UNIT));
      const slow = first > 600 ? ' Slower than our 600 ms limit.' : '';
      return `First full drawing ${Math.round(first)} ms, then ${Math.round(pan)} ms each for ${plural(count, 'redraw')} while moving.${slow}`;
    } finally {
      release(canvas);
    }
  }

  function showDrawing(source) {
    const small = $('#drawn');
    small.height = Math.round(small.width * source.height / source.width);
    small.getContext('2d').drawImage(source, 0, 0, small.width, small.height);
    small.hidden = false;
  }

  function checkOffscreen() {
    need(typeof OffscreenCanvas === 'function', 'Not available. The app does not need it.');
    const ctx = new OffscreenCanvas(16, 16).getContext('2d');
    need(ctx, 'It exists but cannot draw. The app does not need it.');
    ctx.fillStyle = 'rgb(10,200,30)';
    ctx.fillRect(0, 0, 16, 16);
    need(ctx.getImageData(8, 8, 1, 1).data[1] === 200, 'It stayed blank. The app does not need it.');
    return 'Draws and reads back';
  }

  const toPng = (canvas) => new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('No picture could be made.'))), 'image/png');
  });

  async function checkBitmap() {
    need(typeof createImageBitmap === 'function', 'Not available. The app does not need it.');
    const canvas = newCanvas(32, 24);
    fillWhole(canvas, [30, 60, 210]);
    const bitmap = await createImageBitmap(await toPng(canvas));
    need(bitmap.width === 32 && bitmap.height === 24, 'The picture came back at the wrong size.');
    fillWhole(canvas, [0, 0, 0]);
    canvas.getContext('2d').drawImage(bitmap, 0, 0);
    need(cornerHolds(canvas, [30, 60, 210]), 'The picture came back blank.');
    return 'Opened a picture and drew it';
  }

  // Quick facts first, so they are on screen while the heavy ones run.
  const AUTO = [
    ['mode', 'Opened as', 5, checkMode],
    ['screen', 'Screen size', 5, checkScreen],
    ['edges', 'Safe edges of the screen', 5, checkEdges],
    ['version', 'iPadOS version', 5, checkVersion],
    ['secure', 'Secure address', 5, checkSecure],
    ['sw', 'Offline use (service worker)', 10, checkServiceWorker],
    ['cache', 'Offline files (cache storage)', 10, checkCache],
    ['estimate', 'Storage space', 10, checkEstimate],
    ['persist', 'Protected storage', 10, checkPersist],
    ['idb', 'Saving 2 MB and reading it back', 20, checkDatabase],
    ['worker', 'Work in the background', 15, checkWorker],
    ['offscreen', 'Off-screen drawing', 10, checkOffscreen],
    ['bitmap', 'Quick picture opening', 10, checkBitmap],
    ['canvas', 'Largest drawing surface', 30, checkLargestCanvas],
    ['four', 'Four big drawing surfaces at once', 30, checkFourCanvases],
    ['draw', 'Drawing 10,000 shapes', 45, checkDrawing],
  ];

  async function runAutomatic() {
    for (const [i, [key, name, seconds, check]] of AUTO.entries()) {
      $('#progress').textContent = `Running check ${i + 1} of ${AUTO.length}: ${name}. The page may pause for a moment.`;
      setLine(key, 'running');
      await pause(20); // lets the line appear before a check that blocks the page
      try {
        setLine(key, 'works', await withLimit(seconds * 1000, check));
      } catch (error) {
        failLine(key, error);
      }
    }
    autoDone = true;
    $('#progress').textContent = 'The automatic checks are finished. Now do the six checks in part 2.';
    showResult();
  }

  // --- checks that need a tap

  /** Tap results outlive a reload: iPadOS may drop the page while the camera is open. */
  function remember(open = '') {
    try {
      const kept = TAP_KEYS.map((key) => [key, lines.get(key).word, lines.get(key).value]);
      sessionStorage.setItem(SAVED, JSON.stringify({ open, kept, numbers }));
    } catch (error) { /* only a convenience */ }
  }

  function recall() {
    let saved = null;
    try {
      saved = JSON.parse(sessionStorage.getItem(SAVED));
      if (!saved) return;
      for (const [name] of FIELDS) {
        if (/^(camera|library|pen|touch|pressure)/.test(name) || TAP_KEYS.includes(name)) numbers[name] = saved.numbers[name] || 0;
      }
      for (const [key, word, value] of saved.kept) {
        if (word === 'works' || word === 'fails') setLine(key, word, value, numbers[key]);
      }
      if (saved.open) {
        setLine(saved.open, 'fails', 'The page started again while the picker was open. The iPad may be short of memory. Try once more.');
        remember();
      }
    } catch (error) { /* a damaged note is worth nothing */ }
  }

  function finishTap(key, word, value, status) {
    setLine(key, word, value, status);
    remember();
  }

  const card = (key) => $(`[data-card="${key}"]`);

  /** Ask a yes-or-no question inside a card; a new question replaces the old one. */
  function ask(key, question, onAnswer) {
    clearAsk(key);
    const box = document.createElement('div');
    box.className = 'ask';
    const text = document.createElement('p');
    text.textContent = question;
    box.append(text);
    for (const answer of ['Yes', 'No']) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'plain';
      button.textContent = answer;
      button.addEventListener('click', () => onAnswer(answer === 'Yes'));
      box.append(button);
    }
    card(key).append(box);
  }

  function clearAsk(key) {
    for (const old of card(key).querySelectorAll('.ask, canvas.look')) old.remove();
  }

  /** EXIF orientation of a JPEG, 1 to 8, or 0 when it has none. 1 is upright as stored. */
  async function orientationTag(file) {
    const view = new DataView(await file.slice(0, 2 ** 17).arrayBuffer());
    if (view.byteLength < 4 || view.getUint16(0) !== 0xFFD8) return 0;
    for (let at = 2; at + 18 < view.byteLength && view.getUint8(at) === 0xFF; at += 2 + view.getUint16(at + 2)) {
      if (view.getUint16(at) !== 0xFFE1 || view.getUint32(at + 4) !== 0x45786966) continue; // "Exif"
      const tiff = at + 10;
      const little = view.getUint16(tiff) === 0x4949;
      const list = tiff + view.getUint32(tiff + 4, little);
      for (let i = 0; i < view.getUint16(list, little); i += 1) {
        const entry = list + 2 + i * 12;
        if (view.getUint16(entry, little) === 0x0112) return view.getUint16(entry + 8, little);
      }
      return 0;
    }
    return 0;
  }

  async function readPicture(key, file) {
    clearAsk(key);
    setLine(key, 'running', 'Opening the picture');
    const url = URL.createObjectURL(file);
    const img = new Image();
    try {
      const start = performance.now();
      // The same way the app does it (intake/image.js), so the answer carries over.
      await withLimit(30000, async () => {
        img.src = url;
        await img.decode();
      });
      const { naturalWidth: width, naturalHeight: height } = img;
      const scale = Math.min(1, 640 / Math.max(width, height));
      const look = newCanvas(Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale)));
      look.className = 'look';
      const ctx = look.getContext('2d');
      ctx.drawImage(img, 0, 0, look.width, look.height);
      const { data } = ctx.getImageData(0, 0, look.width, look.height);
      const time = performance.now() - start;

      const megapixels = width * height / 1e6;
      const slower = DECODE_CLASSES.findIndex((limit) => time <= limit);
      const type = file.type || 'no type given';
      Object.assign(numbers, {
        [`${key}Mp`]: Math.max(1, Math.round(megapixels)),
        [`${key}Type`]: /jpe?g/i.test(type) ? 1 : /hei[cf]/i.test(type) ? 2 : 3,
        [`${key}Time`]: slower < 0 ? 7 : slower + 1,
        [`${key}Up`]: 0,
      });
      need(data.some((v, i) => i % 4 !== 3 && v > 8), 'The picture came back completely black.');
      const tag = await orientationTag(file).catch(() => 0);
      const facts = `${type}, ${width} by ${height} (${megapixels.toFixed(1)} megapixels), ${(file.size / 2 ** 20).toFixed(1)} MB, `
        + `opened in ${Math.round(time)} ms, rotation mark ${tag || 'none'}`;
      finishTap(key, 'works', facts);
      ask(key, 'Is this picture the right way up?', (yes) => {
        numbers[`${key}Up`] = yes ? 1 : 2;
        finishTap(key, yes ? 'works' : 'fails', `${facts}, ${yes ? 'the right way up' : 'NOT the right way up'}`);
      });
      card(key).append(look);
    } catch (error) {
      failLine(key, error);
      remember();
    } finally {
      img.removeAttribute('src');
      URL.revokeObjectURL(url);
    }
  }

  function setUpPicker(key) {
    const input = $(`#file-${key}`);
    input.addEventListener('change', () => {
      remember();
      if (input.files[0]) readPicture(key, input.files[0]);
    });
    input.addEventListener('cancel', () => finishTap(key, 'tap', 'It was closed without a picture. Try again.'));
    return () => {
      input.value = ''; // or choosing the same photo twice sends no event
      setLine(key, 'tap', 'Waiting for a picture');
      remember(key);
      input.click();
    };
  }

  let sharePicture = null;
  async function setUpShare() {
    try {
      need(navigator.share && navigator.canShare, `Sharing is not available.${NEEDS_HTTPS}`);
      const canvas = newCanvas(240, 240);
      const ctx = canvas.getContext('2d');
      ['#35e6a4', '#37b6ff', '#9a7bff', '#ff5a1f'].forEach((colour, i) => {
        ctx.fillStyle = colour;
        ctx.fillRect((i % 2) * 120, (i >> 1) * 120, 120, 120);
      });
      // Made before the tap: waiting for it inside the tap would use up the tap's permission.
      sharePicture = new File([await toPng(canvas)], 'dabble-test.png', { type: 'image/png' });
      need(navigator.canShare({ files: [sharePicture] }), 'This browser does not share pictures.');
    } catch (error) {
      sharePicture = null;
      failLine('share', error);
    }
  }

  async function doShare() {
    if (!sharePicture) return setUpShare();
    setLine('share', 'tap', 'Waiting for the share sheet');
    try {
      const opening = navigator.share({ files: [sharePicture] });
      await withLimit(180000, () => opening);
      return finishTap('share', 'works', 'The share sheet opened and finished');
    } catch (error) {
      if (error && error.name === 'AbortError') return finishTap('share', 'works', 'The share sheet opened and was closed without sharing');
      failLine('share', error);
      return remember();
    }
  }

  async function doSound() {
    clearAsk('sound');
    let audio;
    try {
      const Context = window.AudioContext || window.webkitAudioContext;
      need(Context, 'Not available.');
      audio = new Context();
      const before = audio.state;
      const waking = audio.resume();
      const volume = audio.createGain();
      volume.connect(audio.destination);
      volume.gain.setValueAtTime(0, audio.currentTime);
      volume.gain.linearRampToValueAtTime(0.25, audio.currentTime + 0.05);
      volume.gain.linearRampToValueAtTime(0, audio.currentTime + 1.3);
      for (const [i, pitch] of [523.25, 659.25, 783.99].entries()) {
        const note = audio.createOscillator();
        note.frequency.value = pitch;
        note.connect(volume);
        note.start(audio.currentTime + i * 0.25);
        note.stop(audio.currentTime + 1.4);
      }
      setLine('sound', 'running', 'Playing');
      const clock = audio.currentTime;
      await withLimit(5000, async (job) => {
        await waking;
        // "running" can be a lie (WebKit bug 291892); a clock that moves is better proof.
        while (audio.currentTime <= clock && !job.expired) await pause(50);
      });
      const facts = `Sound was ${before} before the tap and ${audio.state} after it`;
      finishTap('sound', 'works', facts);
      ask('sound', 'Did you hear three soft notes?', (yes) => {
        finishTap('sound', yes ? 'works' : 'fails', `${facts}, ${yes ? 'heard' : 'NOT heard'}`);
      });
      await pause(1500);
    } catch (error) {
      failLine('sound', error instanceof NoAnswer ? new NoAnswer(`Sound stayed ${audio.state}. ${error.message}`) : error);
      remember();
    } finally {
      if (audio && audio.close) audio.close().catch(() => {});
    }
  }

  function setUpPenPad() {
    const pad = $('#pad-pen');
    const canvas = $('canvas', pad);
    const down = new Map();
    const seen = { types: new Set(), low: Infinity, high: 0, together: false, cancelled: 0 };
    const ink = { pen: '#ff8a1e', touch: '#37b6ff', mouse: '#b9c2d3' };

    const note = () => {
      const names = { pen: 'Pencil', touch: 'finger', mouse: 'mouse' };
      const real = seen.types.has('pen') || seen.types.has('touch');
      Object.assign(numbers, {
        penSeen: seen.types.has('pen') ? 1 : 0,
        touchSeen: seen.types.has('touch') ? 1 : 0,
        pressureSeen: seen.high > seen.low ? 1 : 0,
        touchDuringPen: seen.together ? 1 : 0,
      });
      const parts = [`Seen: ${[...seen.types].map((t) => names[t] || t).join(' and ')}`];
      if (seen.types.has('pen')) {
        parts.push(`Pencil pressure ${seen.low.toFixed(2)} to ${seen.high.toFixed(2)}`,
          seen.together ? 'a hand touch also arrived while the Pencil was down' : 'no hand touch while the Pencil was down');
      }
      if (seen.cancelled) parts.push(`${plural(seen.cancelled, 'touch', 'touches')} canceled by the iPad`);
      finishTap('pen', real ? 'works' : 'tap', parts.join(', '));
    };
    const place = (event) => {
      const box = pad.getBoundingClientRect();
      return [event.clientX - box.left - pad.clientLeft, event.clientY - box.top - pad.clientTop];
    };

    const feel = (event) => {
      if (event.pointerType !== 'pen') return;
      seen.low = Math.min(seen.low, event.pressure);
      seen.high = Math.max(seen.high, event.pressure);
    };

    pad.addEventListener('pointerdown', (event) => {
      feel(event);
      if (canvas.width !== pad.clientWidth) Object.assign(canvas, { width: pad.clientWidth, height: pad.clientHeight });
      try { pad.setPointerCapture(event.pointerId); } catch (error) { /* the pointer is already gone */ }
      const penDown = [...down.values()].some((p) => p.type === 'pen');
      const touchDown = [...down.values()].some((p) => p.type === 'touch');
      if ((event.pointerType === 'touch' && penDown) || (event.pointerType === 'pen' && touchDown)) seen.together = true;
      down.set(event.pointerId, { type: event.pointerType, at: place(event) });
      seen.types.add(event.pointerType);
      note();
    });
    pad.addEventListener('pointermove', (event) => {
      const pointer = down.get(event.pointerId);
      if (!pointer) return;
      feel(event);
      const ctx = canvas.getContext('2d');
      const next = place(event);
      ctx.strokeStyle = ink[pointer.type] || ink.mouse;
      ctx.lineWidth = pointer.type === 'pen' ? 1 + event.pressure * 10 : 6;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(...pointer.at);
      ctx.lineTo(...next);
      ctx.stroke();
      pointer.at = next;
    });
    for (const type of ['pointerup', 'pointercancel']) {
      pad.addEventListener(type, (event) => {
        if (!down.delete(event.pointerId)) return;
        if (type === 'pointercancel') seen.cancelled += 1;
        note();
      });
    }
  }

  function setUpPinchPad() {
    const pad = $('#pad-pinch');
    const down = new Map();
    let [startGap, stretch, worst] = [0, 1, 1];
    const zoomNow = () => (window.visualViewport ? window.visualViewport.scale : 1);
    const gap = () => {
      const [a, b] = [...down.values()];
      return Math.max(1, Math.hypot(a[0] - b[0], a[1] - b[1]));
    };
    const zoomed = () => {
      if (Math.abs(zoomNow() - 1) > Math.abs(worst - 1)) worst = zoomNow();
      if (Math.abs(worst - 1) <= 0.02) return false;
      finishTap('pinch', 'fails', `The page itself zoomed to ${worst.toFixed(2)} times its size`);
      return true;
    };

    pad.addEventListener('pointerdown', (event) => {
      try { pad.setPointerCapture(event.pointerId); } catch (error) { /* the pointer is already gone */ }
      down.set(event.pointerId, [event.clientX, event.clientY]);
      if (down.size === 2) [startGap, stretch] = [gap(), 1];
    });
    pad.addEventListener('pointermove', (event) => {
      if (!down.has(event.pointerId)) return;
      down.set(event.pointerId, [event.clientX, event.clientY]);
      if (down.size !== 2) return;
      const now = gap() / startGap;
      if (Math.abs(Math.log(now)) > Math.abs(Math.log(stretch))) stretch = now;
    });
    const lifted = async (event) => {
      if (!down.delete(event.pointerId) || down.size) return;
      await pause(400); // a page zoom can settle a little after the fingers lift
      if (zoomed()) return;
      if (Math.abs(Math.log(stretch)) > 0.18) {
        finishTap('pinch', 'works', `Fingers moved ${stretch.toFixed(2)} times apart, the page stayed at ${zoomNow().toFixed(2)}`);
      } else if (lines.get('pinch').word === 'tap') {
        setLine('pinch', 'tap', 'No pinch seen yet. Use two fingers and spread them wide.');
      }
    };
    pad.addEventListener('pointerup', lifted);
    pad.addEventListener('pointercancel', lifted);
    if (window.visualViewport) window.visualViewport.addEventListener('resize', zoomed);
    // Safari's own zoom events, stopped the way the app stops them (ruling P8).
    for (const type of ['gesturestart', 'gesturechange']) {
      document.addEventListener(type, (event) => event.preventDefault(), { passive: false });
    }
  }

  const PROBLEMS = {
    camera: 'You said it did not open, or it was black',
    library: 'You said it did not open',
    share: 'You said nothing opened',
    pen: 'You said nothing happens',
    pinch: 'You said the whole page got bigger',
  };

  async function copyAll() {
    const text = $('#report').textContent;
    let ok = false;
    try {
      const writing = navigator.clipboard.writeText(text); // straight from the tap, or Safari refuses
      await withLimit(3000, () => writing);
      ok = true;
    } catch (error) {
      // Plain http has no clipboard object; the old way still works from a tap.
      getSelection().selectAllChildren($('#report'));
      try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
    }
    $('#copy').textContent = ok ? 'Copied' : 'Not copied. Press and hold the text below';
    setTimeout(() => { $('#copy').textContent = 'Copy everything'; }, 4000);
  }

  function startAgain() {
    try { sessionStorage.removeItem(SAVED); } catch (error) { /* nothing was kept */ }
    location.reload();
  }

  // --- start

  for (const [key, name] of AUTO) addLine(key, name, $('#auto'));
  for (const key of TAP_KEYS) {
    addLine(key, $('h3', card(key)).textContent, card(key));
    setLine(key, 'tap');
  }
  const actions = { camera: setUpPicker('camera'), library: setUpPicker('library'), share: doShare, sound: doSound };
  for (const button of document.querySelectorAll('[data-do]')) {
    const key = button.dataset.do;
    button.addEventListener('click', () => {
      const problem = $(`[data-problem="${key}"]`);
      if (problem) problem.hidden = false;
      actions[key]();
    });
  }
  for (const button of document.querySelectorAll('[data-problem]')) {
    const key = button.dataset.problem;
    button.addEventListener('click', () => finishTap(key, 'fails', PROBLEMS[key]));
  }
  $('#copy').addEventListener('click', copyAll);
  $('#again').addEventListener('click', startAgain);
  setUpPenPad();
  setUpPinchPad();
  setUpShare();
  recall();
  // A touch on the page means the picker is gone, even where Safari sends no cancel event.
  addEventListener('pointerdown', () => remember(), true);
  addEventListener('resize', () => {
    if (!autoDone) return;
    setLine('screen', 'works', checkScreen());
    setLine('edges', 'works', checkEdges());
  });

  // For the browser test.
  window.__probe = {
    get done() { return autoDone; },
    get code() { return packCode(numbers); },
    get numbers() { return { ...numbers }; },
    get lines() { return Object.fromEntries([...lines].map(([key, l]) => [key, { name: l.name, word: l.word, value: l.value }])); },
  };
  runAutomatic();
}
