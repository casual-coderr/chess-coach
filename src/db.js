// Local storage: IndexedDB for games, analyses, key moments and puzzles; small
// settings in localStorage. Nothing leaves the device.

const DB_NAME = 'chess-coach';
const VERSION = 1;
let dbp = null;

function open() {
  if (dbp) return dbp;
  dbp = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('games')) {
        const s = db.createObjectStore('games', { keyPath: 'id' });
        s.createIndex('date', 'date');
      }
      if (!db.objectStoreNames.contains('analyses')) db.createObjectStore('analyses', { keyPath: 'gameId' });
      if (!db.objectStoreNames.contains('moments')) {
        const s = db.createObjectStore('moments', { keyPath: 'id' });
        s.createIndex('gameId', 'gameId');
      }
      if (!db.objectStoreNames.contains('puzzles')) {
        const s = db.createObjectStore('puzzles', { keyPath: 'id' });
        s.createIndex('due', 'due');
      }
      if (!db.objectStoreNames.contains('attempts')) db.createObjectStore('attempts', { keyPath: 'id', autoIncrement: true });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbp;
}

const done = (req) => new Promise((res, rej) => { req.onsuccess = () => res(req.result); req.onerror = () => rej(req.error); });

async function tx(store, mode, fn) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const t = db.transaction(store, mode);
    const s = t.objectStore(store);
    let out;
    Promise.resolve(fn(s)).then((v) => { out = v; });
    t.oncomplete = () => resolve(out);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
}

export const db = {
  get: (store, key) => tx(store, 'readonly', (s) => done(s.get(key))),
  all: (store) => tx(store, 'readonly', (s) => done(s.getAll())),
  put: (store, val) => tx(store, 'readwrite', (s) => done(s.put(val))),
  putMany: (store, vals) => tx(store, 'readwrite', (s) => Promise.all(vals.map((v) => done(s.put(v))))),
  del: (store, key) => tx(store, 'readwrite', (s) => done(s.delete(key))),
  byIndex: (store, index, key) => tx(store, 'readonly', (s) => done(s.index(index).getAll(key))),
  clear: (store) => tx(store, 'readwrite', (s) => done(s.clear())),
  count: (store) => tx(store, 'readonly', (s) => done(s.count())),
};

export async function deleteByGame(store, gameId) {
  const rows = await db.byIndex(store, 'gameId', gameId);
  await tx(store, 'readwrite', (s) => Promise.all(rows.map((r) => done(s.delete(r.id)))));
}

export async function exportAll() {
  const out = { app: 'chess-coach', version: 1, exported: Date.now(), settings: settings.get(), stock: kv.get('stock', []), daily: kv.get('daily', null) };
  for (const s of ['games', 'analyses', 'moments', 'puzzles', 'attempts']) out[s] = await db.all(s);
  return out;
}

export async function importAll(data) {
  if (!data || data.app !== 'chess-coach') throw new Error('Not a Chess Coach backup file');
  for (const s of ['games', 'analyses', 'moments', 'puzzles', 'attempts']) {
    if (Array.isArray(data[s])) await db.putMany(s, data[s]);
  }
  if (data.settings) settings.set(data.settings);
  // Older backups have neither of these.
  if (Array.isArray(data.stock)) kv.set('stock', [...new Map([...kv.get('stock', []), ...data.stock].map((r) => [r[0], r])).values()]);
  if (data.daily) kv.set('daily', data.daily);
  globalThis.dispatchEvent?.(new Event('coach-imported')); // restored puzzles may still need proving
}

export async function wipeAll() {
  for (const s of ['games', 'analyses', 'moments', 'puzzles', 'attempts']) await db.clear(s);
  kv.del('stock');
  kv.del('daily');
  settings.set({ themeLevel: {}, streak: 0, bestStreak: 0 });
}

// ---------- small JSON values (localStorage; in memory when there is none) ----------
const memory = new Map();
export const kv = {
  get(key, fallback) {
    try { const v = memory.get(key) ?? localStorage.getItem(`coach.${key}`); return v == null ? fallback : JSON.parse(v); } catch { return fallback; }
  },
  set(key, value) {
    const v = JSON.stringify(value);
    try { localStorage.setItem(`coach.${key}`, v); memory.delete(key); } catch { memory.set(key, v); }
  },
  del(key) {
    memory.delete(key);
    try { localStorage.removeItem(`coach.${key}`); } catch {}
  },
};

// ---------- settings (localStorage) ----------
const DEFAULTS = {
  chesscom: '', lichess: '', depth: 14, sound: true, puzzleRating: 1200, puzzleRd: 250,
  streak: 0, bestStreak: 0, autoAnalyze: true, importMonths: 2, themeLevel: {}, speed: 'fast', scoreSide: 'mine',
};
let S = null;
export const settings = {
  get() {
    if (!S) { try { S = { ...DEFAULTS, ...(JSON.parse(localStorage.getItem('coach.settings')) || {}) }; } catch { S = { ...DEFAULTS }; } }
    return S;
  },
  set(patch) {
    S = { ...settings.get(), ...patch };
    try { localStorage.setItem('coach.settings', JSON.stringify(S)); } catch {}
    return S;
  },
};
