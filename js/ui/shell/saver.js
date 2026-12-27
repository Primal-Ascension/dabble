/**
 * All progress saves go through here (`ctx.saver`, SPEC 8.6, screens.md 0.9). It outlives the
 * screens: a state is let go only when the store has it, or a newer one, so leaving a painting is
 * safe at any moment, also with a full disk.
 *
 * Which reason counts when several saves have failed (screens.md 0.9, ruling P10): a database that
 * has gone silent says `lost` only after 20 s or more, when the newer saves of a busy painter have
 * run out of time as well. The notice must then say that the app has to be closed, so nothing but a
 * save that succeeds, or a full disk met by a save sent after `lost` was known, may take that reason
 * away again.
 */
import { SAVE_RETRY_MS, STORE_TRANSACTION_MS } from '../../config.js';
import { createEmitter } from '../../core/events.js';

/**
 * @param {{getStore: () => (Object|null), onAllSaved?: () => void, retryMs?: number,
 *   answerMs?: number}} options `getStore` is asked for every save and its method called afresh, so
 *   that a reopened store, or a test's replacement, is used at once. `onAllSaved` runs when the last
 *   failure is cured.
 */
export function createSaver({ getStore, onAllSaved = () => {}, retryMs = SAVE_RETRY_MS, answerMs = STORE_TRANSACTION_MS }) {
  /**
   * What the store has not confirmed, by painting.
   * @type {Map<string, {progress: any, fields: Object, unsaved: Map<string, number>, version: number,
   *   savedVersion: number, failedVersion: number, failed: boolean, code: string|null,
   *   codeVersion: number, lostAt: number}>} `failedVersion`: the newest state that failed.
   *   `codeVersion`: the state that `code` is about; an answer about an older state can arrive after
   *   that of a newer one. `lostAt`: how many saves had been sent when `lost` came in last
   */
  const entries = new Map();
  const events = createEmitter();
  let retryTimer = 0;
  let count = 0;
  /** Saves sent so far, tries of the same state included. */
  let sends = 0;

  const failedIds = () => [...entries].filter(([, entry]) => entry.failed).map(([id]) => id);

  function changed() {
    const failing = failedIds().length > 0;
    if (failing && !retryTimer) retryTimer = setInterval(retry, retryMs);
    if (!failing && retryTimer) { clearInterval(retryTimer); retryTimer = 0; }
    events.emit('change');
  }

  /** The five rules of screens.md 0.9 but the last, which is in `send`. */
  function counts(entry, version, code, turn) {
    if (code === null) return false; // rule 2: no answer never replaces a code
    if (entry.code === null) return true;
    if (code === 'lost') return entry.code !== 'quota' || version >= entry.codeVersion; // rules 1 and 3
    // By the order of sending: only what was asked after the bad news shows that the database is back.
    if (entry.code === 'lost') return code === 'quota' && turn > entry.lostAt; // rules 1 and 3
    return version >= entry.codeVersion; // rule 4
  }

  /** @param {string|null} code null: no answer in time @param {number} turn which of all saves it was */
  function fail(id, entry, version, code, turn) {
    if (entries.get(id) !== entry) return;
    if (counts(entry, version, code, turn)) {
      if (code === 'lost') entry.lostAt = sends;
      // A late `lost` about an older state does not make the one we know of any older.
      entry.codeVersion = code === 'lost' && entry.code === 'lost' ? Math.max(version, entry.codeVersion) : version;
      entry.code = code;
    }
    entry.failedVersion = Math.max(entry.failedVersion, version);
    entry.failed = true;
    changed();
  }

  /** A painting that was deleted in another window can never be saved again. */
  async function dropIfGone(id, entry) {
    try {
      const list = await getStore().list();
      if (entries.get(id) === entry && !list.some((meta) => meta.id === id)) {
        entries.delete(id);
        changed();
      }
    } catch { /* the store has other troubles; the state is kept */ }
  }

  /** `answered` runs when the store has said yes or no, or has said nothing for too long. */
  async function send(id, entry, names, answered = () => {}) {
    const { version, progress } = entry;
    const turn = ++sends;
    // The progress may be stored already, with only a thumbnail still owed.
    const extra = version === entry.savedVersion;
    const failed = (code) => {
      // A failure says nothing once this state, or a newer one, has been stored.
      if (extra ? version >= entry.savedVersion : version > entry.savedVersion) fail(id, entry, version, code, turn);
    };
    const fields = {};
    for (const name of names) fields[name] = entry.fields[name];
    const timer = setTimeout(() => { failed(null); answered(); }, answerMs);
    try {
      const store = getStore();
      if (!store) throw Object.assign(new Error('The store is not open'), { code: 'unavailable' });
      await store.saveProgress(id, progress, fields);
    } catch (error) {
      const code = (error && error.code) || 'io';
      failed(code);
      if (code === 'io' && entries.get(id) === entry) await dropIfGone(id, entry);
      answered();
      return;
    } finally {
      clearTimeout(timer);
    }
    if (entries.get(id) !== entry) { answered(); return; }
    entry.savedVersion = Math.max(entry.savedVersion, version);
    for (const name of names) if (entry.unsaved.get(name) <= version) entry.unsaved.delete(name);
    entry.code = null; // rule 5: the database answers again
    entry.codeVersion = 0;
    const cured = entry.failed && version >= entry.failedVersion;
    if (cured) entry.failed = false;
    if (entry.version === version) {
      if (entry.unsaved.size > 0) { // an older save that carried these failed; the progress is safe
        resend(id, entry);
      } else {
        entries.delete(id);
      }
    }
    changed();
    if (cured && failedIds().length === 0) onAllSaved();
    answered();
  }

  /** Everything again: the store may have nothing of it. */
  const resend = (id, entry) => new Promise((answered) => { send(id, entry, [...entry.unsaved.keys()], answered); });

  /** @returns {Promise<void>} when every painting tried has its answer; it never rejects */
  async function retry() {
    await Promise.all([...entries].filter(([, entry]) => entry.failed).map(([id, entry]) => resend(id, entry)));
  }

  return {
    /**
     * Keep this state and store it. Never throws or rejects.
     * @param {string} id
     * @param {any} progress handed over: do not change it afterwards
     * @param {{filledCount?: number, complete?: boolean, elapsedMs?: number, thumb?: Blob|null}} [fields]
     *   what is left out keeps its last value
     */
    save(id, progress, fields = {}) {
      let entry = entries.get(id);
      if (!entry) {
        entry = { fields: {}, unsaved: new Map(), version: 0, savedVersion: 0, failedVersion: 0, failed: false, code: null, codeVersion: 0, lostAt: 0 };
        entries.set(id, entry);
      }
      const given = Object.keys(fields).filter((name) => fields[name] !== undefined && fields[name] !== null);
      entry.progress = progress;
      entry.version = ++count;
      for (const name of given) {
        entry.fields[name] = fields[name];
        entry.unsaved.set(name, entry.version);
      }
      const others = [...entries].filter(([, other]) => other.failed && other !== entry);
      // The store merges a waiting save with the next one, so only after a failure is more owed.
      if (entry.failed) resend(id, entry);
      else send(id, entry, given);
      for (const [otherId, other] of others) resend(otherId, other);
      changed();
    },

    /**
     * The newest state the store has not confirmed. Whoever opens a painting prefers it to the store's.
     * @param {string} id
     * @returns {{progress: any, fields: Object, failed: boolean, code: string|null}|null}
     */
    pending(id) {
      const entry = entries.get(id);
      return entry ? { progress: entry.progress, fields: { ...entry.fields }, failed: entry.failed, code: entry.code } : null;
    },

    /** Ids whose last save failed, or had no answer in time. @returns {string[]} */
    get failed() { return failedIds(); },

    retry,

    /** After a painting was deleted. That may have made room, so the others are tried again. */
    drop(id) {
      if (entries.delete(id)) changed();
      retry();
    },

    /** After all paintings were deleted. */
    dropAll() {
      entries.clear();
      changed();
    },

    /** @param {() => void} fn called after every change of `pending` or `failed` @returns {() => void} */
    onChange: (fn) => events.on('change', fn),
  };
}
