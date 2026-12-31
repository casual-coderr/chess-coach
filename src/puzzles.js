// Puzzle maker and trainer. Puzzles come from two places: a pack of human-rated Lichess
// puzzles matched to your weaknesses (pack.js) and your own games, where every solver move
// must be the only good one. They come back on a spaced-repetition schedule.
import { Chess } from './chess.js';
import { db, settings, kv } from './db.js';
import { auxEngine, enginePool } from './engine.js';
import { readLine, uciMove } from './motifs.js';
import { lineWp } from './analysis.js';
import { TAGS } from './coach.js';
import { context, loadStock } from './pack.js';
import * as L from './logic.js';

export const THEMES = L.THEMES;
const MOTIF_THEME = { hanging: 'hanging', fork: 'fork', pin: 'pin', skewer: 'pin', discovered: 'discovered', mate: 'mate', back_rank: 'back_rank', smothered: 'mate', combination: 'tactic', promotion: 'promotion' };

export function themeOfLine(r) {
  if (!r) return 'positional';
  return MOTIF_THEME[r.motif] || (r.kind === 'mate' ? 'mate' : 'tactic');
}

// Shortest prefix of an engine line that already wins the material (or mates).
function solutionFromPV(fen, pv, r) {
  if (!pv?.length) return [];
  if (r.kind === 'mate') {
    const n = Math.min(pv.length, (r.mateIn || 1) * 2 - 1);
    return pv.slice(0, n % 2 ? n : n - 1);
  }
  for (const k of [1, 3, 5, 7]) {
    if (k > pv.length) break;
    const rr = readLine(fen, pv.slice(0, k), {});
    if (rr.gain >= Math.max(2, r.gain - 1)) return pv.slice(0, k);
  }
  return pv.slice(0, Math.min(pv.length, 3) % 2 ? Math.min(pv.length, 3) : 1);
}

function estimateRating(p) {
  const userMoves = Math.ceil(p.solution.length / 2) || 1;
  const add = { discovered: 180, pin: 120, back_rank: 60, fork: 80, mate: 100, tactic: 200, positional: 250, endgame: 200, opening: 150, defend: 120, hanging: 0, promotion: 120 };
  return Math.round(900 + 160 * (userMoves - 1) + (add[p.themes[0]] || 100));
}

function ownPuzzle(game, fields) {
  const p = L.newPuzzle({ ...fields, rated: !L.isQuiet(fields), intro: L.introFor(game, fields.ply) });
  p.title = L.neutralTitle(p);
  p.rating = estimateRating(p);
  return p;
}

// ---- puzzles from the key moments of an analysed game ----
// Tactics ("line") are only served once checkPending has proved them.
export function puzzlesFromMoments(game, moments, analysis) {
  const out = [];
  for (const m of moments) {
    const side = m.fen.split(' ')[1];
    if (m.kind === 'chance' || (m.kind === 'error' && m.chanceMotif)) {
      if (m.found && m.kind === 'chance') continue; // you found it — no need to drill it
      const r = readLine(m.fen, m.pv, { mate: analysis.pos[m.ply].eval?.mate > 0 ? analysis.pos[m.ply].eval.mate : null });
      if (r.kind === 'quiet') continue;
      const sol = solutionFromPV(m.fen, m.pv, r);
      if (!sol.length) continue;
      out.push(ownPuzzle(game, {
        id: `pz:${m.id}:find`, fen: m.fen, side, solution: sol, kind: 'line',
        themes: [themeOfLine(r)], tags: m.tags.length ? m.tags : ['missed_tactic'], source: 'mistake',
        gameId: game.id, ply: m.ply, playedSan: m.playedSan,
      }));
    } else if (m.kind === 'error') {
      const defensive = m.tags.some((t) => ['ignored_threat', 'allowed_tactic', 'hanging_piece', 'removed_defender', 'allowed_fork', 'allowed_pin', 'allowed_discovered', 'allowed_mate', 'back_rank'].includes(t));
      const theme = defensive ? 'defend' : (TAGS[m.tags[0]]?.theme || 'positional');
      out.push(ownPuzzle(game, {
        id: `pz:${m.id}:safe`, fen: m.fen, side, solution: [m.best], kind: defensive ? 'safe' : 'best',
        themes: [THEMES[theme] ? theme : 'positional'], tags: m.tags, source: 'mistake',
        gameId: game.id, ply: m.ply, playedSan: m.playedSan,
      }));
    }
    // The tactic that punished you — play it from the other side.
    if (m.kind === 'error' && m.refutation?.length >= 1) {
      const after = analysis.pos[m.ply + 1];
      const r = readLine(m.fenAfter, m.refutation, { mate: after?.eval?.mate > 0 ? after.eval.mate : null });
      if (r.kind === 'mate' || (r.kind === 'material' && r.gain >= 2)) {
        const sol = solutionFromPV(m.fenAfter, m.refutation, r);
        if (sol.length) out.push(ownPuzzle(game, {
          id: `pz:${m.id}:flip`, fen: m.fenAfter, side: m.fenAfter.split(' ')[1], solution: sol, kind: 'line',
          themes: [themeOfLine(r)], tags: m.tags, source: 'flip', gameId: game.id, ply: m.ply + 1,
          note: `This is the move that was played against you in one of your games (${m.playedSan}).`,
        }));
      }
    }
  }
  return out;
}

export async function savePuzzles(list) {
  let added = 0;
  for (const p of list) {
    if (await db.get('puzzles', p.id)) continue;
    await db.put('puzzles', p);
    added++;
  }
  return added;
}

// ---- proving own-game puzzles ----
const needsCheck = (p) => !p.retired && p.source !== 'lichess' && p.kind === 'line' && !p.checked && p.rated !== false;
const needsIntro = (p) => !p.retired && p.source !== 'lichess' && p.gameId && p.intro === undefined;

// Tests saved puzzles that have not been tested yet and fills in missing intro moves, several
// at once. Everything is read from the database, so it carries on after a restart.
// Returns how many records it dealt with.
const inFlight = new Set();
export async function checkPending({ gameId = null, limit = Infinity, cancelled = () => false, pool = enginePool } = {}) {
  const todo = (await db.all('puzzles'))
    .filter((p) => (!gameId || p.gameId === gameId) && (needsCheck(p) || needsIntro(p)) && !inFlight.has(p.id))
    .sort((a, b) => b.created - a.created);
  const depth = Math.max(14, settings.get().depth);
  let n = 0;
  while (todo.length && n < limit && !cancelled()) {
    const group = todo.splice(0, Math.min(6, limit - n)).filter((p) => !inFlight.has(p.id));
    for (const p of group) inFlight.add(p.id);
    try {
      const results = await pool.map(group.filter(needsCheck).map((p) => [p]), async (engine, p) => {
        try { return await L.strictSolution(p.fen, p.solution, (fen) => engine.analyze(fen, { depth, multiPV: 2 })); }
        catch (e) {
          if (e.engineDead) throw e; // the pool hands it to another worker
          console.warn('puzzle check failed', p.id, e);
          return null;
        }
      }, { cancelled });
      for (const p of group) {
        const res = results.get(p);
        if (needsCheck(p) && !res) continue; // try again another time
        const game = p.gameId ? await db.get('games', p.gameId) : null;
        const fresh = await db.get('puzzles', p.id); // it may have been solved meanwhile
        if (!fresh) continue;
        if (res && needsCheck(fresh)) L.applyCheck(fresh, res);
        if (needsIntro(fresh)) fresh.intro = L.introFor(game, fresh.ply);
        fresh.title = L.neutralTitle(fresh);
        await db.put('puzzles', fresh);
        n++;
      }
    } finally { for (const p of group) inFlight.delete(p.id); }
  }
  return n;
}

// ---- checking a move during a puzzle ----
// Best winning chance in a position, remembered for the last few positions asked about.
const bestCache = new Map();
function bestEval(fen) {
  let hit = bestCache.get(fen);
  if (!hit) {
    hit = auxEngine.analyze(fen, { depth: 12, multiPV: 1 }).then((r) => lineWp(r.lines[0]) ?? 50);
    hit.catch(() => bestCache.delete(fen));
    bestCache.set(fen, hit);
    if (bestCache.size > 30) bestCache.delete(bestCache.keys().next().value);
  }
  return hit;
}

// Call when a puzzle opens: does half of checkMove's work while you think.
export function warmUp(p) {
  if (!p?.fen || (p.checked && L.isRated(p))) return Promise.resolve();
  return bestEval(p.fen).then(() => {}, () => {});
}

export async function checkMove(p, fen, uci, step) {
  const expected = p.solution[step];
  if (uci === expected || (expected && uci.slice(0, 4) === expected.slice(0, 4) && !expected[4] && uci[4] === 'q')) return { ok: true, exact: true };
  const c = new Chess(fen);
  const m = uciMove(c, uci);
  if (!m) return { ok: false };
  if (c.isCheckmate()) return { ok: true, exact: false, final: true };
  // Proved puzzles have one answer at every step.
  if (p.checked && L.isRated(p)) return { ok: false };
  // Another move may be just as good: ask the engine.
  const [wpBest, alt] = await Promise.all([bestEval(fen), auxEngine.analyze(c.fen(), { depth: 12, multiPV: 1 })]);
  const wpAlt = 100 - (lineWp(alt.lines[0]) ?? 50);
  const tolerance = p.kind === 'safe' ? 6 : p.kind === 'best' ? 3 : 2;
  const winsToo = p.kind === 'line' ? wpAlt >= 85 && wpBest - wpAlt <= tolerance + 3 : wpBest - wpAlt <= tolerance;
  return { ok: winsToo, exact: false, final: winsToo, wpBest, wpAlt };
}

// ---- results: hidden difficulty and spaced repetition ----
export async function recordResult(p, success, { usedHint = false } = {}) {
  const fresh = (await db.get('puzzles', p.id)) || { ...p };
  const start = L.startLevel(await db.all('games'));
  const r = L.applyResult(fresh, success, usedHint, settings.get(), start);
  settings.set(r.patch);
  const { attempts, successes, reps, lapses, interval, ease, due, lastResult, lastSeen } = r.puzzle;
  Object.assign(p, { attempts, successes, reps, lapses, interval, ease, due, lastResult, lastSeen });
  await db.put('puzzles', r.puzzle);
  await db.put('attempts', r.attempt);
  return { streak: r.streak };
}

// ---- choosing what to train ----
async function planContext(profile) {
  const [ctx, stock, records] = await Promise.all([context(profile), loadStock(), db.all('puzzles')]);
  return { ...ctx, rowsByTheme: stock.byTheme, records, now: Date.now() };
}

// A puzzle gets its record the first time it is served.
async function keep(list, records) {
  const ids = new Set(records.map((p) => p.id));
  const fresh = list.filter((p) => !ids.has(p.id));
  if (fresh.length) await db.putMany('puzzles', fresh);
}

let planQueue = Promise.resolve();
// Today's ten. Fixed for the local day; only ever added to.
export function dailyPlan(profile) {
  const job = planQueue.then(() => buildDaily(profile));
  planQueue = job.catch(() => {});
  return job;
}

async function buildDaily(profile) {
  const c = await planContext(profile);
  const date = L.localDate(c.now);
  const old = kv.get('daily', null);
  const saved = old?.date === date ? old : { date, items: [], focus: c.focus };
  const byId = new Map(c.records.map((p) => [p.id, p]));
  const items = saved.items.filter((i) => byId.has(i.id)).map((i) => ({ puzzle: byId.get(i.id), why: i.why }));
  const added = L.extendPlan({ ...c, items, date });
  if (added.length) {
    await keep(added.map((i) => i.puzzle), c.records);
    items.push(...added);
  }
  // Until something is known about you the focus stays open.
  const focus = saved.focus?.length ? saved.focus : c.focus;
  kv.set('daily', { date, focus, items: items.map((i) => ({ id: i.puzzle.id, why: i.why })) });
  const out = items.map((i) => ({ puzzle: i.puzzle, why: i.why, result: L.firstResult(c.attempts, i.puzzle.id, date) }));
  const mix = { mistake: 0, weakness: 0, missed: 0 };
  for (const i of out) mix[i.why]++;
  const done = out.filter((i) => i.result).length;
  return { date, items: out, mix, focus, done, complete: out.length > 0 && done === out.length };
}

let lastShown = new Set();
export async function trainingSet(profile, { theme = null, size = 10 } = {}) {
  const c = await planContext(profile);
  const set = L.pickTraining({ ...c, theme, size, seed: String(c.now), recent: lastShown });
  await keep(set, c.records);
  lastShown = new Set(set.map((p) => p.id));
  return set;
}

// Quiet positions from your games: practice only. Due ones first.
export async function mistakeSet({ size = 10 } = {}) {
  const now = Date.now();
  return (await db.all('puzzles'))
    .filter((p) => p.source === 'mistake' && !p.retired && !L.isRated(p))
    .sort((a, b) => L.isDue(b, now) - L.isDue(a, now) || !!a.attempts - !!b.attempts || (a.attempts ? a.due - b.due : b.created - a.created))
    .slice(0, size);
}

export async function themeStats(profile) {
  const c = await planContext(profile);
  const served = new Set(c.records.map((p) => p.id));
  return L.STAT_THEMES.map((t) => {
    const available = c.records.filter((p) => !p.attempts && p.themes.includes(t) && L.isRated(p) && L.isServable(p)).length
      + (c.rowsByTheme[t] || []).filter((r) => !served.has(`li:${r.id}`)).length;
    const n = c.needs[t];
    return { theme: t, label: THEMES[t].label, attempts: n.attempts, solveRate: n.solveRate, available, weight: n.weight, need: n.need, state: n.state };
  }).sort((a, b) => b.need - a.need || b.weight - a.weight);
}

export async function activity(days) {
  return L.activityDays(await db.all('attempts'), days);
}
