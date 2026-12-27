/**
 * Every sound in the app, synthesized with Web Audio (no audio files).
 *
 * Signal path: voices -> bus -> compressor -> safety curve -> volume -> out.
 * Everything is tuned to C major pentatonic, so any sounds that overlap
 * (a pop under a chime, a fast swipe) still agree with each other.
 */

/** Nominal length of each sound in seconds, from first to last sample. */
export const SOUND_SECONDS = Object.freeze({
  pop: 0.105,
  wrong: 0.19,
  select: 0.06,
  colorDone: 0.8,
  complete: 2.1,
  tap: 0.032,
  zoom: 0.24,
});

/** Names that `play` accepts. */
export const SOUND_NAMES = Object.freeze(Object.keys(SOUND_SECONDS));

const C4 = 261.63;
const PENTATONIC = [0, 2, 4, 7, 9];
const POP_STEPS = PENTATONIC.length * 2; // two octaves, then wrap

// Small detunes so a run of pops does not sound like a machine. A fixed cycle
// rather than Math.random keeps renders repeatable.
const CENTS = [0, 4, -3, 5, -5, 2, -2];

// Pops 46 ms apart at most: a 40-a-second swipe arrives every 25 ms, so every
// second one plays, evenly. The value sits below 50 ms because currentTime
// moves in blocks of a few milliseconds and would otherwise cause gaps.
const POP_GAP = 0.046;
const MAX_PER_SECOND = 22;
const MAX_AT_ONCE = 8;
// Chimes matter more than pops: they skip the rate limit and have a slot kept
// free, but cannot stack on themselves.
const CHIMES = { colorDone: 0.3, complete: 1 };
// Shortest time in seconds between two sounds of one name; 1 at most, because
// `admit` forgets older ones.
const GAPS = { pop: POP_GAP, ...CHIMES };

// Starting exactly at currentTime can land inside a block that has already
// been rendered, which cuts the attack off and clicks.
const LIVE_LEAD = 0.004;
// How long a sound asked for while the context is still waking may wait.
const WAKE_WINDOW_MS = 300;
// A new compressor starts closed (seen in Chromium) and opens at the speed of
// its release, so a first pop came out at a quarter of its level. A fast release
// opens it within WARM_UP seconds, and live sounds wait for that.
const WARM_UP = 0.03;
const WARM_UP_RELEASE = 0.003;

const semitones = (n) => Math.pow(2, n / 12);

/** A finite number from anything at all, or 0. Number(Symbol()) would throw. */
function toNumber(value) {
  try {
    const n = Number(value);
    return Number.isFinite(n) ? n : 0;
  } catch (e) {
    return 0;
  }
}

/** Runs one audio call that may fail, now or by a rejected promise. */
function quietly(call) {
  try {
    const p = call();
    if (p && p.catch) p.catch(() => {});
  } catch (e) { /* painting must carry on without sound */ }
}

/**
 * Pitch a pop settles on, before the few cents of variation.
 * @param {number} streak pieces painted in a row, 0 upward
 * @returns {number} frequency in Hz
 */
export function popFrequency(streak) {
  const step = popStep(streak);
  const octave = Math.floor(step / PENTATONIC.length);
  return C4 * semitones(PENTATONIC[step % PENTATONIC.length] + 12 * octave);
}

function popStep(streak) {
  const n = Math.floor(toNumber(streak));
  return n > 0 ? n % POP_STEPS : 0;
}

/** Soft attack, exponential decay, then a short straight run to true zero. */
function envelope(param, t, attack, length, peak) {
  const tail = Math.min(0.012, length * 0.2);
  param.value = 0;
  param.setValueAtTime(0, t);
  param.linearRampToValueAtTime(peak, t + attack);
  param.exponentialRampToValueAtTime(peak * 0.012, t + length - tail);
  param.linearRampToValueAtTime(0, t + length);
}

/** One enveloped oscillator, optionally gliding from `from` to `freq`. */
function tone(v, o) {
  const { ctx } = v;
  const t = v.t + (o.at || 0);
  const osc = ctx.createOscillator();
  const amp = ctx.createGain();
  osc.type = o.type || 'sine';
  if (o.detune) osc.detune.value = o.detune;
  osc.frequency.setValueAtTime(o.from || o.freq, t);
  if (o.from) osc.frequency.exponentialRampToValueAtTime(o.freq, t + o.glide);
  envelope(amp.gain, t, o.attack, o.length, o.peak);
  osc.connect(amp);
  if (o.lowpass) {
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.Q.value = 0.5;
    lp.frequency.setValueAtTime(o.lowpass, t);
    if (o.lowpassTo) {
      lp.frequency.exponentialRampToValueAtTime(o.lowpassTo, t + o.length * 0.7);
    }
    amp.connect(lp);
    lp.connect(v.out);
  } else {
    amp.connect(v.out);
  }
  osc.start(t);
  osc.stop(t + o.length);
  v.sources.push(osc);
}

/** One enveloped burst of band-passed noise. */
function noise(v, o) {
  const { ctx } = v;
  const src = ctx.createBufferSource();
  const band = ctx.createBiquadFilter();
  const amp = ctx.createGain();
  src.buffer = v.noise;
  src.loop = true;
  band.type = 'bandpass';
  band.Q.value = o.q;
  band.frequency.setValueAtTime(o.freq, v.t);
  if (o.to) band.frequency.exponentialRampToValueAtTime(o.to, v.t + o.length);
  envelope(amp.gain, v.t, o.attack, o.length, o.peak);
  src.connect(band);
  band.connect(amp);
  amp.connect(v.out);
  src.start(v.t);
  src.stop(v.t + o.length);
  v.sources.push(src);
}

/** A small rounded bell: the overtones die first, leaving a pure note. */
function bell(v, at, freq, length, peak) {
  tone(v, { at, freq, attack: 0.006, length, peak });
  tone(v, { at, freq: freq * 2, attack: 0.005, length: length * 0.5, peak: peak * 0.2 });
  tone(v, { at, freq: freq * 3, attack: 0.004, length: length * 0.25, peak: peak * 0.06 });
}

/** A warm brass-like note: two detuned triangles behind a closing filter. */
function horn(v, at, freq, length, peak) {
  for (const detune of [-5, 5]) {
    tone(v, {
      at, freq, detune, type: 'triangle', attack: 0.018, length,
      peak: peak / 2, lowpass: Math.min(3200, freq * 5), lowpassTo: freq * 1.8,
    });
  }
}

const RECIPES = {
  // A bubble: the pitch slides up into the note as the level falls away.
  pop(v, opts, count) {
    const step = popStep(opts.streak);
    const freq = popFrequency(opts.streak) * semitones(CENTS[count % CENTS.length] / 100);
    // The ear is more sensitive higher up, so higher pops are made quieter.
    const peak = 0.3 * (1 - 0.035 * step);
    const length = SOUND_SECONDS.pop;
    tone(v, { freq, from: freq * 0.62, glide: 0.022, attack: 0.005, length, peak });
    tone(v, {
      freq: freq * 2, from: freq * 1.3, glide: 0.018,
      attack: 0.004, length: 0.045, peak: peak * 0.16,
    });
  },

  // Triangle rather than sine: its overtones let a tablet speaker, which has
  // no real bass, still carry the thud.
  wrong(v) {
    tone(v, {
      type: 'triangle', freq: 98, from: 165, glide: 0.09,
      attack: 0.007, length: SOUND_SECONDS.wrong, peak: 0.2, lowpass: 420,
    });
  },

  select(v) {
    tone(v, { freq: C4 * 3, from: C4 * 2.5, glide: 0.012, attack: 0.004, length: SOUND_SECONDS.select, peak: 0.13 });
  },

  tap(v) {
    tone(v, { freq: C4 * 2, attack: 0.003, length: SOUND_SECONDS.tap, peak: 0.1 });
    noise(v, { freq: 1500, q: 0.8, attack: 0.002, length: 0.014, peak: 0.03 });
  },

  zoom(v) {
    noise(v, { freq: 320, to: 950, q: 0.9, attack: 0.09, length: SOUND_SECONDS.zoom, peak: 0.19 });
  },

  colorDone(v) {
    const notes = [7, 12, 16, 19]; // G4 C5 E5 G5
    notes.forEach((n, i) => {
      const at = i * 0.075;
      const last = i === notes.length - 1;
      bell(v, at, C4 * semitones(n), last ? SOUND_SECONDS.colorDone - at : 0.32, last ? 0.2 : 0.16);
    });
  },

  // "Ta-ta-ta TAAA, ta-TAAAAA" up a C chord, then a held chord with bells.
  complete(v) {
    const end = SOUND_SECONDS.complete;
    const melody = [
      [0, 7, 0.2], [0.13, 12, 0.2], [0.26, 16, 0.2], [0.39, 19, 0.36], [0.62, 16, 0.2],
    ];
    for (const [at, n, length] of melody) {
      horn(v, at, C4 * semitones(n), length, 0.2);
      horn(v, at, C4 * semitones(n - 12), length, 0.09);
    }
    const hit = 0.76;
    const chord = [[-12, 0.12], [0, 0.09], [7, 0.08], [12, 0.08], [16, 0.08], [19, 0.17]];
    for (const [n, peak] of chord) horn(v, hit, C4 * semitones(n), end - hit, peak);
    const sparkle = [12, 16, 19, 24, 28];
    sparkle.forEach((n, i) => {
      const at = hit + 0.1 + i * 0.09;
      bell(v, at, C4 * semitones(n), Math.min(0.75, end - at), 0.075 - i * 0.007);
    });
  },
};

/** Half a second of repeatable white noise. */
function makeNoise(ctx) {
  const buffer = ctx.createBuffer(1, Math.floor(ctx.sampleRate / 2), ctx.sampleRate);
  const data = buffer.getChannelData(0);
  let s = 0x2545f491;
  for (let i = 0; i < data.length; i++) {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    data[i] = s / 0x80000000;
  }
  return buffer;
}

/** Straight up to 0.6, then bends and never passes 0.86, whatever comes in. */
function safetyCurve() {
  const n = 4097;
  const curve = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    const a = Math.abs(x);
    curve[i] = a <= 0.6 ? x : Math.sign(x) * (0.6 + 0.28 * Math.tanh((a - 0.6) / 0.28));
  }
  return curve;
}

const clampVolume = (v) => (v === Infinity ? 1 : Math.min(1, Math.max(0, toNumber(v))));
const pageHidden = () => typeof document !== 'undefined' && document.hidden;

/**
 * Creates the sound player (SPEC 8.6):
 *
 *     createSound({enabled = true, volume = 0.5, context}?): {unlock(), play(name, {streak, at}?): boolean,
 *       setEnabled(on), isEnabled(), setVolume(v), destroy()}
 *       // names: pop, wrong, select, colorDone, complete, tap, zoom
 *
 * - Nothing touches Web Audio until `unlock()`. Call it first in every tap
 *   handler and in `pointerdown` on the picture.
 * - After the page has been hidden, the next `unlock()` builds a new audio
 *   context and closes the old one.
 * - Nothing here ever throws to its caller. Without audio, `play` returns false.
 *
 * @param {object} [options]
 * @param {boolean} [options.enabled=true]
 * @param {number} [options.volume=0.5] 0 to 1
 * @param {BaseAudioContext} [options.context] used instead of a new
 *   AudioContext; the caller keeps ownership, so it is never suspended, closed
 *   or replaced
 * @returns {{unlock: function(): void,
 *   play: function(string, {streak?: number, at?: number}=): boolean,
 *   setEnabled: function(boolean): void, isEnabled: function(): boolean,
 *   setVolume: function(number): void, destroy: function(): void}}
 */
export function createSound(options) {
  const { enabled = true, volume = 0.5, context } = options || {};
  const owned = !context;
  const offline = !!context && typeof context.startRendering === 'function';

  let on = !!enabled;
  let level = clampVolume(volume);
  let unlocked = false;
  let destroyed = false;
  let ctx = null;
  let bus = null;
  let master = null;
  let output = [];
  let noiseBuffer = null;
  let voices = [];
  let starts = []; // {name, t} of the last second and of what is booked
  let popCount = 0;
  let waiting = null;
  let restTimer = 0;
  let stale = false; // the page was hidden since this context was built
  let ready = 0; // time on the context's clock from which sounds are full size

  /** Takes the graph apart and, when the context is ours, closes it. */
  function release() {
    const old = ctx;
    const nodes = output;
    ctx = bus = master = noiseBuffer = null;
    output = [];
    voices = [];
    stale = false;
    if (!old) return;
    quietly(() => old.removeEventListener('statechange', onStateChange));
    for (const node of nodes) quietly(() => node.disconnect());
    if (owned && old.state !== 'closed') quietly(() => old.close());
  }

  /** Makes sure there is a usable context and graph. May throw; `unlock` catches. */
  function build() {
    // Safari can stay silent after a spell in the background while the context
    // says 'running', so its state cannot be trusted: always start afresh.
    if (ctx && owned && (stale || ctx.state === 'closed')) release();
    if (ctx) return true;
    const Ctor = globalThis.AudioContext || globalThis.webkitAudioContext;
    if (!context && !Ctor) return false;
    if (owned) {
      // 'ambient' lets the painter's own music keep playing (Safari 16.4+).
      try {
        if (navigator.audioSession) navigator.audioSession.type = 'ambient';
      } catch (e) { /* optional nicety */ }
    }
    ctx = context || new Ctor();
    // A replacement context starts its clock at zero, so old times mean nothing.
    voices = [];
    starts = [];

    bus = ctx.createGain();
    output = [bus];
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -12;
    comp.knee.value = 8;
    comp.ratio.value = 6;
    comp.attack.value = 0.003;
    comp.release.setValueAtTime(WARM_UP_RELEASE, ctx.currentTime);
    comp.release.setValueAtTime(0.14, ctx.currentTime + WARM_UP);
    const safety = ctx.createWaveShaper();
    safety.curve = safetyCurve();
    master = ctx.createGain();
    master.gain.value = level;
    bus.connect(comp);
    comp.connect(safety);
    safety.connect(master);
    master.connect(ctx.destination);
    output = [bus, comp, safety, master];
    noiseBuffer = makeNoise(ctx);
    ready = offline ? 0 : ctx.currentTime + WARM_UP;
    ctx.addEventListener('statechange', onStateChange);
    return true;
  }

  /** Resumes from any state but running: 'suspended', and Safari's 'interrupted'. */
  function wake() {
    if (offline || !ctx || !on || pageHidden()) return;
    if (ctx.state === 'running' || ctx.state === 'closed') return;
    quietly(() => ctx.resume()); // if it fails, the next touch tries again
  }

  function onStateChange() {
    if (!waiting || !ctx || ctx.state !== 'running') return;
    const { name, opts, asked } = waiting;
    waiting = null;
    if (performance.now() - asked <= WAKE_WINDOW_MS) play(name, opts);
  }

  /** Fades out whatever is sounding, then lets the audio hardware sleep. */
  function rest() {
    waiting = null;
    if (!ctx || offline) return;
    const now = ctx.currentTime;
    for (const v of voices) {
      quietly(() => v.out.gain.setTargetAtTime(0, now, 0.006));
      for (const s of v.sources) quietly(() => s.stop(now + 0.05)); // may have ended
    }
    voices = [];
    if (!owned) return;
    clearTimeout(restTimer);
    restTimer = setTimeout(() => {
      if (ctx && ctx.state === 'running' && (!on || pageHidden())) {
        quietly(() => ctx.suspend());
      }
    }, 80);
  }

  function onHide() {
    if (ctx) stale = true;
    rest();
  }

  // The old context is woken here all the same: it may work, and until the
  // first tap it is all there is (a replay needs no tap).
  function onVisibility() {
    if (pageHidden()) onHide();
    else wake();
  }

  // On a touch screen pointerdown does not count as a user gesture, so a
  // resume() made there may be ignored until the finger lifts. These listeners
  // finish the job, and also recover after a phone call or Siri.
  const GESTURES = ['pointerup', 'touchend', 'click', 'keydown'];
  function listen(add) {
    if (typeof window === 'undefined') return;
    const method = add ? 'addEventListener' : 'removeEventListener';
    for (const type of GESTURES) window[method](type, unlock, { capture: true, passive: true });
    document[method]('visibilitychange', onVisibility);
    // Safari does not always send visibilitychange when it puts a page away.
    window[method]('pagehide', onHide);
    window[method]('pageshow', wake);
  }

  /**
   * Opens, reopens or resumes the audio as needed. Call it first in every tap
   * handler and in pointerdown on the picture: it is cheap once running.
   */
  function unlock() {
    if (destroyed) return;
    if (!unlocked) {
      unlocked = true;
      listen(true);
    }
    // A muted app never opens the audio hardware, nor does one out of sight.
    if (!on || pageHidden()) return;
    try {
      if (build()) wake();
    } catch (e) {
      release(); // no audio available now: the next touch tries again
    }
  }

  /** Whether the limits leave room for this sound at time t. Changes no limit. */
  function admit(name, t) {
    const now = ctx.currentTime;
    voices = voices.filter((v) => v.end > now);
    starts = starts.filter((s) => s.t > now - 1);
    // Distances are taken both ways, so a sound booked for later with `at`
    // does not silence everything before it.
    const near = (s, seconds) => Math.abs(t - s.t) < seconds;
    if (starts.some((s) => s.name === name && near(s, GAPS[name] || 0))) return false;
    const sounding = voices.filter((v) => v.end > t).length;
    if (name in CHIMES) return sounding < MAX_AT_ONCE;
    return sounding < MAX_AT_ONCE - 1
      && starts.filter((s) => !(s.name in CHIMES) && near(s, 1)).length < MAX_PER_SECOND;
  }

  function start(name, o) {
    const soonest = offline ? ctx.currentTime : Math.max(ctx.currentTime + LIVE_LEAD, ready);
    const t = Math.max(soonest, toNumber(o.at));
    if (!admit(name, t)) return false;
    const out = ctx.createGain();
    out.connect(bus);
    const voice = { ctx, out, t, end: t + SOUND_SECONDS[name], sources: [], noise: noiseBuffer };
    RECIPES[name](voice, o, popCount);
    // Counted only now: a sound that failed must not hold back the next one.
    if (name === 'pop') popCount++;
    starts.push({ name, t });
    voices.push(voice);
    let left = voice.sources.length;
    for (const s of voice.sources) {
      s.onended = () => { if (--left === 0) out.disconnect(); };
    }
    return true;
  }

  /**
   * Plays a sound now, or at `at` on the context's clock.
   *
   * @param {string} name one of SOUND_NAMES
   * @param {{streak?: number, at?: number}} [opts] `streak` sets the pitch of a
   *   pop and counts from 0; the game counts from 1, so pass its streak - 1.
   *   An `at` that is past or not a finite number means now
   * @returns {boolean} true if it was started, false if muted, dropped or held
   */
  function play(name, opts) {
    if (destroyed || !unlocked || !on || !ctx || pageHidden()) return false;
    if (!SOUND_NAMES.includes(name)) return false;
    const o = opts || {};
    try {
      if (offline || ctx.state === 'running') return start(name, o);
      // Scheduling on a stopped clock would pile sounds up and release them
      // together, so remember only the latest and drop it if waking is slow.
      waiting = { name, opts: o, asked: performance.now() };
      wake();
    } catch (e) { /* a lost sound is better than a lost tap */ }
    return false;
  }

  function setEnabled(value) {
    const next = !!value;
    if (destroyed || next === on) return;
    on = next;
    if (on) {
      if (unlocked) unlock();
    } else {
      rest();
    }
  }

  function setVolume(v) {
    level = clampVolume(v);
    if (!master || destroyed) return;
    quietly(() => {
      if (offline) master.gain.value = level;
      else master.gain.setTargetAtTime(level, ctx.currentTime, 0.015);
    });
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    clearTimeout(restTimer);
    waiting = null;
    if (unlocked) listen(false);
    release();
  }

  return { unlock, play, setEnabled, isEnabled: () => on, setVolume, destroy };
}
