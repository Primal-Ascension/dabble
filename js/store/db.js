/**
 * Everything the app keeps between visits: paintings in IndexedDB, small settings in localStorage.
 *
 * One transaction per operation, driven only by request callbacks. Safari commits a transaction as
 * soon as it has no request waiting, so nothing in here awaits while a transaction is open; Blobs
 * are read into buffers before one starts.
 *
 * Pictures come in and go out as Blobs but are stored as bytes with their type, because Blobs in
 * IndexedDB are not safe in WebKit:
 * - Reading one could crash Safari on iPadOS 18.4.
 * - In a private tab, putting one fails, and putting two in one transaction can leave it open for
 *   ever: it then blocks every later write, even on a new connection (Playwright's build).
 * - A Blob read from the database can fail with NotFoundError once its record is overwritten or
 *   deleted, for example a gallery thumbnail after the next save (same build).
 *
 * A transaction that gets no answer would silently block every later save, so each has a time
 * limit. After it the connection is dropped and the work is tried once more on a new one.
 */

/** @typedef {import('../paint/game.js').GameSnapshot} GameSnapshot */

/**
 * Where the painter was looking.
 * @typedef {Object} ViewState
 * @property {number} x the world point in the middle of the open area
 * @property {number} y
 * @property {number} scale CSS px per world px
 */

/**
 * State of a painting. The store never looks inside.
 * @typedef {Object} Progress
 * @property {1} v
 * @property {GameSnapshot} game
 * @property {ViewState} view
 */

/**
 * @typedef {Object} PaintingMeta Dates are milliseconds since 1970.
 * @property {string} id
 * @property {string} title
 * @property {string} level
 * @property {number} createdAt
 * @property {number} updatedAt
 * @property {number} width
 * @property {number} height
 * @property {number} regionCount
 * @property {number} colorCount
 * @property {number} filledCount
 * @property {boolean} complete
 * @property {number|null} completedAt the first time the painting was finished
 * @property {number} elapsedMs
 * @property {Blob|null} thumb
 */

/** Limit of one database transaction, in ms (SPEC 4.1, same name and value as in config.js). */
const STORE_TRANSACTION_MS = 10000;

/** 2 added the draft slot. */
const DB_VERSION = 2;
/** The parts of a painting. */
const STORES = ['meta', 'puzzle', 'photo', 'progress'];
/** The draft slot has a store of its own, so that writing a large photo never holds up a save. */
const DRAFT = 'draft';
const SETTINGS_KEY = 'dabble.settings';

const MESSAGES = {
  quota: 'There is no space left to save. Delete a painting or free up some storage, then try again.',
  unavailable: 'Paintings cannot be saved here. If this is a private tab, use a normal one.',
  io: 'The saved paintings did not respond. Please try again, or close the app and open it again.',
  lost: 'The saved paintings stopped responding. Try again, or close the app fully and open it again.'
    + ' If that does not help, restart the iPad.',
  blocked: 'The app is busy in another window. Close that window and try again.',
  newer: 'A newer version of the app is open in another window. Close this one and open it again.',
  closed: 'The saved paintings are closed. Open the app again.',
  missing: 'That painting is no longer saved on this device.',
};

/**
 * What every method rejects with. `message` can be shown to the user as it is. Codes:
 * - 'quota': no space left
 * - 'unavailable': the database cannot be opened here (private tab, another window, a newer
 *   version, or closed)
 * - 'lost': the connection was lost and reopening failed, or a transaction got no answer twice
 * - 'io': anything else, and a painting that does not exist
 */
export class StoreError extends Error {
  /**
   * @param {'quota'|'unavailable'|'lost'|'io'} code
   * @param {string} [message]
   * @param {any} [cause] the browser's own error, for the console
   */
  constructor(code, message = MESSAGES[code], cause = null) {
    super(message);
    this.name = 'StoreError';
    this.code = code;
    this.cause = cause;
  }
}

function toStoreError(error) {
  if (error instanceof StoreError) return error;
  const full = error && (error.name === 'QuotaExceededError' || error.code === 22);
  return new StoreError(full ? 'quota' : 'io', undefined, error);
}

/** A Blob as plain data, and back. */
const pack = async (blob) => (blob ? { buffer: await blob.arrayBuffer(), type: blob.type } : null);
const unpack = (saved) => (saved ? new Blob([saved.buffer], { type: saved.type }) : null);

/** A thumbnail that cannot be read must not cost the painting it belongs to. */
const packThumb = (blob) => pack(blob).catch((error) => {
  console.warn('Saving without a thumbnail', error);
  return null;
});

/** Let a newer waiting save take the place of an older one. */
function join(older, newer) {
  newer.fields = { ...older.fields, ...newer.fields };
  newer.thumb = newer.thumb || older.thumb;
  newer.finishedAt = older.finishedAt === null ? newer.finishedAt : older.finishedAt;
  newer.waiters = [...older.waiters, ...newer.waiters];
  return newer;
}

let lastStamp = 0;

/** Ids sort by creation time, also when several are made in the same millisecond. */
function newId() {
  lastStamp = Math.max(Date.now(), lastStamp + 1);
  const random = crypto.getRandomValues(new Uint8Array(6));
  return lastStamp.toString(36).padStart(9, '0') + Array.from(random, (n) => (n % 36).toString(36)).join('');
}

/** Open the database once. A request cannot be cancelled, so one that answers too late is closed. */
function openDatabase(name, timeoutMs) {
  return new Promise((resolve, reject) => {
    let blocked = false;
    let gaveUp = false;
    // Reading `indexedDB` itself throws where storage is switched off.
    const request = indexedDB.open(name, DB_VERSION);
    const timer = setTimeout(() => {
      gaveUp = true;
      reject(blocked
        ? new StoreError('unavailable', MESSAGES.blocked)
        : new DOMException('The database did not open in time', 'TimeoutError'));
    }, timeoutMs);
    request.onupgradeneeded = () => {
      const db = request.result;
      for (const store of [...STORES, DRAFT]) {
        if (!db.objectStoreNames.contains(store)) {
          db.createObjectStore(store, store === 'meta' ? { keyPath: 'id' } : undefined);
        }
      }
    };
    request.onblocked = () => { blocked = true; };
    request.onerror = () => {
      clearTimeout(timer);
      reject(request.error);
    };
    request.onsuccess = () => {
      clearTimeout(timer);
      if (gaveUp) request.result.close();
      else resolve(request.result);
    };
  });
}

/**
 * Run `work` in one transaction. Resolves with the value given to `done` once everything is
 * stored; on any failure the whole transaction is undone and the promise rejects. Without an
 * answer in `limitMs` it rejects with 'lost', whether or not the abort is ever confirmed.
 * @param {(tx: IDBTransaction, ask: (request: IDBRequest, then: (result: any) => void) => void,
 *   done: (value: any) => void) => void} work
 */
function transact(db, names, mode, limitMs, work) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(names, mode);
    let result;
    let failure = null;
    const guard = (fn) => {
      try {
        fn();
      } catch (error) {
        failure = failure || error;
        try { tx.abort(); } catch { /* already undone */ }
      }
    };
    const timer = setTimeout(() => {
      reject(new StoreError('lost', undefined, failure));
      try { tx.abort(); } catch { /* it is just ending; doing the work again does no harm */ }
    }, limitMs);
    tx.oncomplete = () => {
      clearTimeout(timer);
      resolve(result);
    };
    tx.onerror = (event) => { failure = failure || event.target.error; };
    tx.onabort = () => {
      clearTimeout(timer);
      // Requests cut short only say AbortError; the transaction knows why.
      const vague = !failure || failure.name === 'AbortError';
      reject((vague && tx.error) || failure || new Error('Transaction aborted'));
    };
    const ask = (request, then) => { request.onsuccess = () => guard(() => then(request.result)); };
    guard(() => work(tx, ask, (value) => { result = value; }));
  });
}

/**
 * Open the paintings store.
 *
 * All methods return promises and reject with a `StoreError`; its codes are listed there. A failed
 * call never holds up a later one: each reconnects by itself.
 *
 * @param {Object} [options]
 * @param {string} [options.name] database name
 * @param {number} [options.openTimeoutMs] how long to wait for the database to open
 * @param {number} [options.transactionMs] limit of one transaction, opening not included. After it
 *   the transaction is aborted and tried once more on a new connection.
 * @param {(kind: string, tx: IDBTransaction) => void} [options.onWrite] for tests: called inside
 *   every write transaction, after its changes are queued. Throwing makes the write fail.
 * @returns {Promise<Store>}
 */
export async function openStore({
  name = 'dabble', openTimeoutMs = 15000, transactionMs = STORE_TRANSACTION_MS, onWrite = () => {},
} = {}) {
  /** @type {Promise<IDBDatabase>|null} */
  let connection = null;
  let openedBefore = false;
  let closed = false;
  /** Writes that have not finished. */
  const pending = new Set();
  /** Paintings being created, for removeAll. */
  const creating = new Set();
  /**
   * Progress saves by painting id: one is being written (`done` settles when no more follow), at
   * most one waits in `next`. While `holds` is above 0 a delete is under way and none is started.
   */
  const saves = new Map();
  /** Calls that change the draft slot are numbered: the newest wins, however long each one takes. */
  let draftCalls = 0;
  /** Number of the call whose photo went into the slot last. */
  let draftPut = 0;

  function emptyDraft(tx, call) {
    if (draftPut < call) tx.objectStore(DRAFT).clear();
  }

  function connect() {
    if (closed) return Promise.reject(new StoreError('unavailable', MESSAGES.closed));
    if (connection) return connection;
    const open = () => openDatabase(name, openTimeoutMs);
    const mine = open().catch(async (error) => {
      if (error instanceof StoreError || error.name !== 'UnknownError') throw error;
      // Safari's word for "the database process is gone"; it is often back a moment later.
      await new Promise((resolve) => { setTimeout(resolve, 300); });
      return open();
    }).then((db) => {
      openedBefore = true;
      const forget = () => {
        db.close();
        if (connection === mine) connection = null;
      };
      // Another window wants to upgrade or delete the database: let go, reopen on next use.
      db.onversionchange = forget;
      db.onclose = forget;
      if (closed) db.close();
      return db;
    }).catch((error) => {
      if (connection === mine) connection = null;
      if (error instanceof StoreError) throw error;
      if (error.name === 'VersionError') throw new StoreError('unavailable', MESSAGES.newer, error);
      if (openedBefore) throw new StoreError('lost', undefined, error);
      // Never opened yet, so nothing was lost, but the same remedies apply.
      const silent = error.name === 'UnknownError' || error.name === 'TimeoutError';
      throw new StoreError('unavailable', silent ? MESSAGES.lost : undefined, error);
    });
    connection = mine;
    return mine;
  }

  async function run(names, mode, work) {
    for (let attempt = 0; ; attempt++) {
      const used = connect();
      const db = await used;
      try {
        return await transact(db, names, mode, transactionMs, work);
      } catch (cause) {
        const error = toStoreError(cause);
        const again = attempt === 0 && error.code !== 'quota' && cause.name !== 'DataCloneError';
        if (again || error.code === 'lost') {
          db.close(); // running transactions still finish
          if (connection === used) connection = null;
        }
        if (!again) throw error;
      }
    }
  }

  const read = (names, work) => run(names, 'readonly', work);
  const write = (names, work) => run(names, 'readwrite', work);

  /** Remember a write until it settles, so that flush() can wait for it. */
  async function track(promise) {
    pending.add(promise);
    try {
      return await promise;
    } catch (error) {
      throw toStoreError(error);
    } finally {
      pending.delete(promise);
    }
  }

  async function writeProgress(id, job) {
    const thumb = await packThumb(job.thumb);
    const found = await write(['meta', 'progress'], (tx, ask, done) => {
      ask(tx.objectStore('meta').get(id), (meta) => {
        if (!meta) return done(false);
        Object.assign(meta, job.fields, { updatedAt: job.at });
        if (meta.completedAt === null) meta.completedAt = job.finishedAt;
        if (thumb) meta.thumb = thumb;
        tx.objectStore('meta').put(meta);
        tx.objectStore('progress').put(job.progress, id);
        onWrite('saveProgress', tx);
        done(true);
        // Saves the wait for the put results, which matters when the page is being hidden.
        if (tx.commit) tx.commit();
      });
    });
    if (!found) throw new StoreError('io', MESSAGES.missing);
  }

  async function drain(id, queue) {
    while (queue.next && queue.holds === 0) {
      const job = queue.next;
      queue.next = null;
      try {
        await writeProgress(id, job);
        for (const waiter of job.waiters) waiter.resolve();
      } catch (error) {
        for (const waiter of job.waiters) waiter.reject(error);
      }
    }
    if (queue.holds === 0) saves.delete(id);
  }

  /**
   * Delete paintings with no save in progress, so that none lands afterwards. Waiting saves are
   * dropped with their painting, but written after all when the delete fails.
   */
  async function deleteQuietly(ids, erase) {
    const held = [];
    for (const id of ids) {
      const queue = saves.get(id);
      if (!queue) continue;
      held.push({ id, queue, waiting: queue.next });
      queue.next = null;
      queue.holds++;
    }
    let erased = false;
    try {
      await Promise.all(held.map(({ queue }) => queue.done));
      await erase();
      erased = true;
    } finally {
      for (const { id, queue, waiting } of held) {
        if (waiting && erased) for (const waiter of waiting.waiters) waiter.resolve();
        else if (waiting) queue.next = queue.next ? join(waiting, queue.next) : waiting;
        queue.holds--;
        if (queue.holds === 0) queue.done = drain(id, queue);
      }
    }
  }

  /** @typedef {typeof store} Store */
  const store = {
    /**
     * All paintings, the most recently worked on first.
     * @returns {Promise<PaintingMeta[]>}
     */
    async list() {
      const metas = await read(['meta'], (tx, ask, done) => ask(tx.objectStore('meta').getAll(), done));
      return metas
        .map((meta) => ({ ...meta, thumb: unpack(meta.thumb) }))
        .sort((a, b) => b.updatedAt - a.updatedAt || (a.id < b.id ? 1 : -1));
    },

    /**
     * Store a new painting. `puzzle` is copied at once. A thumbnail that cannot be read is left out.
     * @param {{title: string, level: string, width: number, height: number, regionCount: number,
     *   colorCount: number, puzzle: ArrayBuffer, photo: Blob, thumb?: Blob | null}} painting
     * @returns {Promise<string>} the new id
     */
    create({ title, level, width, height, regionCount, colorCount, puzzle, photo, thumb }) {
      const id = newId();
      const now = Date.now();
      const insert = async () => {
        const savedPuzzle = puzzle.slice(0);
        const [savedPhoto, savedThumb] = await Promise.all([pack(photo), packThumb(thumb)]);
        const meta = {
          id, title, level, createdAt: now, updatedAt: now, width, height, regionCount, colorCount,
          filledCount: 0, complete: false, completedAt: null, elapsedMs: 0, thumb: savedThumb,
        };
        return write(STORES, (tx, ask, done) => {
          tx.objectStore('meta').put(meta);
          tx.objectStore('puzzle').put(savedPuzzle, id);
          tx.objectStore('photo').put(savedPhoto, id);
          onWrite('create', tx);
          done(id);
        });
      };
      const made = track(insert());
      const settled = () => creating.delete(made);
      creating.add(made);
      made.then(settled, settled);
      return made;
    },

    /**
     * One painting with all its data.
     * @param {string} id
     * @returns {Promise<{meta: PaintingMeta, puzzle: ArrayBuffer, photo: Blob | null, progress: Progress | null} | null>}
     *   null when there is no such painting; `progress` is null until the first save
     */
    async load(id) {
      const found = {};
      await read(STORES, (tx, ask) => {
        for (const part of STORES) ask(tx.objectStore(part).get(id), (value) => { found[part] = value; });
      });
      if (!found.meta) return null;
      return {
        meta: { ...found.meta, thumb: unpack(found.meta.thumb) },
        puzzle: found.puzzle,
        photo: unpack(found.photo),
        progress: found.progress || null,
      };
    },

    /**
     * Save the state of a painting. Safe to call after every tap: while one save is being written
     * only the newest of the later ones is kept, and `progress` is copied at once, so the caller may
     * go on changing its arrays. Fields left out keep their saved value; so does a `thumb` that is
     * empty or cannot be read.
     * @param {string} id
     * @param {Progress} progress must be structured-cloneable and hold no Blob (see the top of this file)
     * @param {{filledCount?: number, complete?: boolean, elapsedMs?: number, thumb?: Blob | null}} [fields]
     * @returns {Promise<void>} resolves when this state or a newer one is stored, or the painting
     *   was deleted meanwhile. Any rejection means "Not saved"; with 'io' the painting may not exist
     *   (any more).
     */
    saveProgress(id, progress, { filledCount, complete, elapsedMs, thumb } = {}) {
      return track(new Promise((resolve, reject) => {
        const fields = {};
        if (filledCount !== undefined) fields.filledCount = filledCount;
        if (complete !== undefined) fields.complete = complete;
        if (elapsedMs !== undefined) fields.elapsedMs = elapsedMs;
        const at = Date.now();
        const job = {
          progress: structuredClone(progress), fields, thumb, at, finishedAt: complete ? at : null, waiters: [{ resolve, reject }],
        };
        const queue = saves.get(id);
        if (queue) {
          queue.next = queue.next ? join(queue.next, job) : job;
          return;
        }
        const fresh = { next: job, done: null, holds: 0 };
        saves.set(id, fresh);
        fresh.done = drain(id, fresh);
      }));
    },

    /**
     * Resolves when nothing is waiting to be written. Never rejects: a failed write is reported to
     * whoever asked for it. Call it on visibilitychange and pagehide, but do not count on it: a save
     * first asked for in `pagehide` is lost when the page closes. Save while the painter paints.
     * @returns {Promise<void>}
     */
    async flush() {
      while (pending.size > 0) await Promise.allSettled([...pending]);
    },

    /**
     * Change the title. Leaves `updatedAt` alone, so the painting keeps its place in the list.
     * Rejects with 'io' when the painting does not exist.
     * @param {string} id
     * @param {string} title
     * @returns {Promise<void>}
     */
    rename(id, title) {
      return track(write(['meta'], (tx, ask, done) => {
        ask(tx.objectStore('meta').get(id), (meta) => {
          if (!meta) return done(false);
          tx.objectStore('meta').put({ ...meta, title });
          onWrite('rename', tx);
          done(true);
        });
      }).then((found) => {
        if (!found) throw new StoreError('io', MESSAGES.missing);
      }));
    },

    /**
     * Delete a painting. An unknown id is not an error.
     * @param {string} id
     * @returns {Promise<void>}
     */
    remove(id) {
      return track(deleteQuietly([id], () => write(STORES, (tx) => {
        for (const part of STORES) tx.objectStore(part).delete(id);
        onWrite('remove', tx);
      })));
    },

    /**
     * Delete every painting, those still being created included, and the draft. Settings stay.
     * @returns {Promise<void>}
     */
    removeAll() {
      const unfinished = [...creating];
      const call = ++draftCalls;
      return track(deleteQuietly([...saves.keys()], async () => {
        await Promise.allSettled(unfinished);
        return write([...STORES, DRAFT], (tx) => {
          for (const part of STORES) tx.objectStore(part).clear();
          emptyDraft(tx, call);
          onWrite('removeAll', tx);
        });
      }));
    },

    /**
     * Keep the photo that waits to become a painting. There is one slot: this replaces the photo in
     * it. The file is stored as it came.
     * @param {Blob} blob
     * @param {{name?: string, takenAt?: number}} [about] `takenAt` in milliseconds since 1970
     * @returns {Promise<void>} also resolves, with nothing stored, when a newer saveDraft, clearDraft
     *   or removeAll was called while the file was being read
     */
    saveDraft(blob, { name: title = '', takenAt = Date.now() } = {}) {
      const call = ++draftCalls;
      const keep = async () => {
        const draft = { buffer: await blob.arrayBuffer(), type: blob.type, name: title, takenAt };
        return write([DRAFT], (tx) => {
          if (call !== draftCalls) return;
          tx.objectStore(DRAFT).put(draft, DRAFT);
          draftPut = call;
          onWrite('saveDraft', tx);
        });
      };
      return track(keep());
    },

    /**
     * The photo in the draft slot, or null when it is empty.
     * @returns {Promise<{blob: Blob, name: string, takenAt: number} | null>}
     */
    async loadDraft() {
      const draft = await read([DRAFT], (tx, ask, done) => ask(tx.objectStore(DRAFT).get(DRAFT), done));
      return draft ? { blob: unpack(draft), name: draft.name, takenAt: draft.takenAt } : null;
    },

    /**
     * Empty the draft slot. An empty slot is not an error.
     * @returns {Promise<void>}
     */
    clearDraft() {
      const call = ++draftCalls;
      return track(write([DRAFT], (tx) => {
        emptyDraft(tx, call);
        onWrite('clearDraft', tx);
      }));
    },

    /**
     * Space used by the whole app (not only paintings), for the notice that space is low. Fields are
     * null where the browser does not say: always over plain http, and before Safari 17.
     * @returns {Promise<{bytes: number | null, quota: number | null, persisted: boolean | null}>}
     */
    async usage() {
      const storage = globalThis.navigator && navigator.storage;
      const ask = async (method) => {
        try {
          return storage && storage[method] ? await storage[method]() : null;
        } catch {
          return null;
        }
      };
      const [estimate, persisted] = await Promise.all([ask('estimate'), ask('persisted')]);
      const number = (value) => (typeof value === 'number' ? value : null);
      return { bytes: number(estimate && estimate.usage), quota: number(estimate && estimate.quota), persisted };
    },

    /**
     * Ask the browser not to clear the app's data when space runs low.
     * @returns {Promise<boolean>} whether it agreed
     */
    async requestPersist() {
      try {
        return Boolean(navigator.storage && navigator.storage.persist && await navigator.storage.persist());
      } catch {
        return false;
      }
    },

    /**
     * Finish what is waiting and close. Later calls reject with 'unavailable'.
     * @returns {Promise<void>}
     */
    async close() {
      await store.flush();
      closed = true;
      const open = connection;
      connection = null;
      if (open) await open.then((db) => db.close(), () => {});
    },
  };

  await connect();
  return store;
}

/** Settings while localStorage refuses to keep them; null as long as it works. */
let memory = null;
const listeners = new Set();

function readSettings() {
  if (memory) return memory;
  try {
    const saved = JSON.parse(localStorage.getItem(SETTINGS_KEY));
    return saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {};
  } catch {
    return {}; // blocked storage, or text that is not ours
  }
}

/**
 * Small preferences. Synchronous. Values must survive JSON. The app's keys: sound (true), tips,
 * installTip, lastPainting (id, or not set).
 */
export const settings = {
  /**
   * @param {string} key
   * @param {any} [fallback] returned when the key was never set
   */
  get(key, fallback) {
    const all = readSettings();
    return Object.prototype.hasOwnProperty.call(all, key) ? all[key] : fallback;
  },

  /**
   * @param {string} key
   * @param {any} value undefined removes the key
   * @throws {TypeError} when JSON cannot hold the value; nothing is changed then
   */
  set(key, value) {
    JSON.stringify(value); // kept in, one bad value would stop every setting from being stored
    const all = { ...readSettings(), [key]: value };
    if (value === undefined) delete all[key];
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(all));
      memory = null;
    } catch {
      memory = all;
    }
    for (const fn of [...listeners]) {
      try {
        fn(key, value);
      } catch (error) {
        console.error('Settings listener failed', error);
      }
    }
  },

  /**
   * Hear about every `set` made in this window.
   * @param {(key: string, value: any) => void} fn
   * @returns {() => void} stops it
   */
  onChange(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
};
