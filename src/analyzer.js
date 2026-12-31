// Background queue: analyses imported games one by one, then extracts your key moments,
// updates the weakness data and turns mistakes into puzzles.
import { db, settings, deleteByGame } from './db.js';
import { analyzeGame, relabel, LABEL_RULES } from './analysis.js';
import { extractMoments } from './coach.js';
import { poolSize } from './engine.js';
import { puzzlesFromMoments, savePuzzles, checkPending } from './puzzles.js';

const listeners = new Set();
export const onQueue = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
const emit = () => { for (const fn of listeners) fn(state); };

export const state = { running: false, current: null, progress: 0, queue: [], lastDone: null, error: null };
let wanted = [];
let stopFlag = false;

export function enqueue(gameIds, { front = false } = {}) {
  for (const id of gameIds) {
    wanted = wanted.filter((x) => x !== id);
    if (front) wanted.unshift(id); else wanted.push(id);
  }
  state.queue = [...wanted];
  emit();
  run();
}

export async function enqueuePending() {
  const [games, analyses] = await Promise.all([db.all('games'), db.all('analyses')]);
  const have = new Set(analyses.map((a) => a.gameId));
  const pending = games.filter((g) => !have.has(g.id) && g.userColor).sort((a, b) => b.date - a.date).map((g) => g.id);
  if (pending.length) enqueue(pending);
  else checkIdle();
}

// Games analysed under older labelling rules get today's labels (no engine needed).
async function relabelOld() {
  let last = null;
  for (const a of await db.all('analyses')) {
    if ((a.rules || 1) >= LABEL_RULES || state.running) continue;
    const g = await db.get('games', a.gameId);
    if (!g) continue;
    try { await db.put('analyses', await relabel(g, a)); last = a.gameId; }
    catch (e) { console.warn('could not relabel', a.gameId, e); }
    await new Promise((r) => setTimeout(r)); // keep the screen responsive
  }
  if (last) { state.lastDone = `${last}#relabel`; emit(); }
}

// Puzzles saved earlier are proved a few at a time whenever no game is being analysed.
let checking = false;
export async function checkIdle() {
  if (checking || state.running) return;
  checking = true;
  try {
    await relabelOld();
    while (!state.running && (await checkPending({ limit: poolSize(), cancelled: () => state.running }))) {
      emit();
      await new Promise((r) => setTimeout(r, 200));
    }
  } catch (e) { console.error('puzzle check failed', e); }
  checking = false;
}
if (typeof indexedDB !== 'undefined') {
  setTimeout(checkIdle, 3000);
  addEventListener('coach-imported', () => checkIdle());
}

export function stopQueue() { stopFlag = true; wanted = []; state.queue = []; emit(); }

let runP = null;
function run() {
  if (runP) return runP;
  stopFlag = false;
  runP = (async () => {
    state.running = true; emit();
    while (wanted.length && !stopFlag) {
      const id = wanted.shift();
      state.queue = [...wanted];
      const game = await db.get('games', id);
      if (!game || (await db.get('analyses', id))) continue;
      state.current = game; state.progress = 0; state.error = null; emit();
      try {
        await processGame(game, (p) => { state.progress = p; emit(); }, () => stopFlag);
      } catch (e) { console.error('analysis failed', e); state.error = e.message; }
      state.lastDone = id;
      emit();
      // Prove this game's puzzles while the engine is warm.
      try { await checkPending({ gameId: id, cancelled: () => stopFlag }); }
      catch (e) { console.error('puzzle check failed', e); }
    }
    state.running = false; state.current = null; emit();
    runP = null;
    checkIdle();
  })();
  return runP;
}

export async function processGame(game, onProgress = () => {}, cancelled = () => false) {
  const a = await analyzeGame(game, {
    depth: settings.get().depth,
    onProgress: (i, n) => onProgress(i / n),
    cancelled,
  });
  if (!a) return null;
  await db.put('analyses', a);
  const me = game.userColor;
  await db.put('games', { ...game, status: 'analysed', accuracy: a.acc, opening: a.opening });
  await deleteByGame('moments', game.id);
  if (me) {
    const moments = extractMoments(game, a);
    await db.putMany('moments', moments);
    await savePuzzles(puzzlesFromMoments(game, moments, a));
  }
  return a;
}

// Re-tag a game after you change which side you played.
export async function rebuildMoments(game) {
  const a = await db.get('analyses', game.id);
  if (!a) return;
  await deleteByGame('moments', game.id);
  if (!game.userColor) return;
  const moments = extractMoments(game, a);
  await db.putMany('moments', moments);
  await savePuzzles(puzzlesFromMoments(game, moments, a));
  checkIdle();
}
