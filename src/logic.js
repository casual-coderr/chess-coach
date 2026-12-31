// Puzzle logic with no storage, network or engine of its own, so it runs in node tests:
// themes, pack rows, hidden difficulty, only-move checking, weakness ranking and set building.
import { Chess } from './chess.js';
import { uciMove } from './motifs.js';
import { lineWp, buildGame } from './analysis.js';

export const THEMES = {
  hanging: { label: 'Free material', hint: 'Something is undefended.' },
  defend: { label: 'Stay safe', hint: 'Your opponent has a threat. Find a move that keeps everything safe.' },
  fork: { label: 'Forks', hint: 'One piece can attack two things at once.' },
  pin: { label: 'Pins & skewers', hint: 'Look for pieces lined up on one line.' },
  discovered: { label: 'Discovered attacks', hint: 'Move one piece to unleash another.' },
  mate: { label: 'Checkmate', hint: 'The king is nearly trapped. Which square does it still have, and what covers it?' },
  back_rank: { label: 'Back rank', hint: 'The king is stuck behind its pawns.' },
  tactic: { label: 'Combinations', hint: 'Two threats almost work. What single thing stops them?' },
  promotion: { label: 'Passed pawns', hint: 'Can a pawn reach the last rank?' },
  endgame: { label: 'Endgames', hint: 'Activate your king and push the right pawn.' },
  opening: { label: 'Openings', hint: 'Develop, control the centre, keep your king safe.' },
  positional: { label: 'Best move', hint: 'No tactic — find the strongest plan.' },
};

export const DAY = 86400000;
export const PLAN_SIZE = 10;
// Themes the pack can serve, most specific first. A row's codes are indexes into this list.
export const PACK_THEMES = ['back_rank', 'mate', 'fork', 'pin', 'discovered', 'hanging', 'promotion', 'defend', 'tactic', 'endgame'];
export const STAT_THEMES = Object.keys(THEMES).filter((t) => !['opening', 'positional', 'defend'].includes(t));
export const BASIC_THEMES = ['hanging', 'fork', 'mate', 'pin'];
export const PHASES = ['opening', 'middlegame', 'endgame'];

// ---------- Lichess themes ----------
const LICHESS = {
  fork: 'fork', pin: 'pin', skewer: 'pin', discoveredAttack: 'discovered', discoveredCheck: 'discovered', doubleCheck: 'discovered',
  hangingPiece: 'hanging', backRankMate: 'back_rank', promotion: 'promotion', underPromotion: 'promotion', advancedPawn: 'promotion',
  defensiveMove: 'defend', sacrifice: 'tactic', deflection: 'tactic', attraction: 'tactic', clearance: 'tactic', interference: 'tactic',
  intermezzo: 'tactic', xRayAttack: 'tactic', trappedPiece: 'tactic', capturingDefender: 'tactic', quietMove: 'tactic', zugzwang: 'tactic',
  collinearMove: 'tactic',
};
export function mapThemes(list) {
  const out = new Set();
  for (const t of list) {
    if (LICHESS[t]) out.add(LICHESS[t]);
    else if (/^mate(In\d+)?$|Mate$/.test(t)) out.add('mate');
    else if (t === 'endgame' || /Endgame$/.test(t)) out.add('endgame');
  }
  return PACK_THEMES.filter((t) => out.has(t));
}
export const phaseIndex = (list) => (list.includes('endgame') ? 2 : list.includes('middlegame') ? 1 : list.includes('opening') ? 0 : -1);
export const openingKey = (name) => (name || '').split(':')[0].toLowerCase().replace(/[^a-z0-9]/g, '');

// ---------- rows: [id, fen, moves, rating, themeCodes, phase, opening, gameUrlPath] ----------
export function decodeRow(row, openings = []) {
  const [id, fen, moves, rating, codes, phase, op, url] = row;
  return {
    id, fen, moves, rating, phase, row,
    themes: [...String(codes)].map((c) => PACK_THEMES[+c]).filter(Boolean),
    opening: typeof op === 'string' ? op || null : openings[op] || null,
    url: url ? `https://lichess.org/${url}` : null,
  };
}

export function newPuzzle(fields, now = Date.now()) {
  return { created: now, due: now, interval: 0, ease: 2.3, reps: 0, lapses: 0, attempts: 0, successes: 0, lastResult: null, ...fields };
}

// The database position is before the opponent's move; play it, the rest is the solution.
export function rowToPuzzle(r, now = Date.now()) {
  const moves = r.moves.split(' ');
  if (moves.length < 2 || !r.themes.length) return null;
  let c, m;
  try { c = new Chess(r.fen); m = uciMove(c, moves[0]); } catch { return null; }
  if (!m) return null;
  return newPuzzle({
    id: `li:${r.id}`, fen: c.fen(), side: c.turn(), intro: { fen: r.fen, uci: moves[0], san: m.san },
    solution: moves.slice(1), kind: 'line', themes: r.themes, tags: [], source: 'lichess', rated: true, checked: true,
    rating: r.rating, title: 'Find the best move', phase: PHASES[r.phase] || null, opening: r.opening,
    ...(r.url ? { url: r.url } : {}),
  }, now);
}

// ---------- puzzle properties ----------
export const isQuiet = (p) => p.kind === 'best' || p.kind === 'safe';
export const isRated = (p) => !isQuiet(p) && (p.rated ?? p.kind === 'line');
export const isServable = (p) => !p.retired && (p.source === 'lichess' || !!p.checked);
export const isDue = (p, now) => !p.attempts || p.due <= now;
export const isOwn = (p) => ['mistake', 'flip', 'game'].includes(p.source);
export const posKey = (fen) => fen.split(' ').slice(0, 2).join(' ');
export const neutralTitle = (p) => (isQuiet(p) ? 'Find a better move' : p.source === 'flip' ? 'Punish the mistake' : 'Find the best move');

export function introFor(game, ply) {
  if (!game?.sans || !(ply >= 1) || ply > game.sans.length) return null;
  const { fens, moves } = buildGame(game.sans.slice(0, ply), game.startFen);
  const m = moves[ply - 1];
  return { fen: fens[ply - 1], uci: m.from + m.to + (m.promotion || ''), san: m.san };
}

// ---------- only-move test ----------
export const ONLY_GAP = 35; // winning-chance points; Lichess's 0.7 on its -1..1 scale

// Walks the solution and keeps it for as long as every solver move is the only good one.
// analyze(fen) resolves to { lines: [{cp|mate, pv}, ...] } (MultiPV 2).
export async function strictSolution(fen, solution, analyze) {
  const c = new Chess(fen);
  let keep = 0, best = null;
  for (let i = 0; i < solution.length; i += 2) {
    const after = new Chess(c.fen());
    const legal = after.moves().length;
    let ok;
    if (legal === 1) {
      ok = !!uciMove(after, solution[i]);
      if (i === 0) best = ok ? solution[0] : null;
    } else {
      const [l1, l2] = (await analyze(c.fen())).lines;
      if (!l1 || (!l2 && l1.mate !== 1)) throw new Error('engine gave no comparison');
      if (i === 0) best = l1.pv[0];
      if (!uciMove(after, solution[i])) break;
      ok = l1.mate === 1 ? after.isCheckmate() : l1.pv[0] === solution[i] && lineWp(l1) - lineWp(l2) >= ONLY_GAP;
    }
    if (!ok) break;
    keep = i + 1;
    uciMove(c, solution[i]);
    if (i + 1 >= solution.length || !uciMove(c, solution[i + 1])) break;
  }
  return { solution: solution.slice(0, keep), best };
}

// What happens to an own-game puzzle after the test.
export function applyCheck(p, res) {
  if (res.solution.length) return Object.assign(p, { solution: res.solution, checked: true, rated: true });
  if (p.source === 'mistake') return Object.assign(p, { kind: 'best', rated: false, solution: [res.best || p.solution[0]], title: 'Find a better move' });
  return Object.assign(p, { retired: true });
}

// ---------- hidden difficulty ----------
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
export function startLevel(games) {
  const g = [...games].sort((a, b) => b.date - a.date).find((x) => x.userColor && (x.userColor === 'w' ? x.whiteElo : x.blackElo));
  return g ? clamp(g.userColor === 'w' ? g.whiteElo : g.blackElo, 600, 2000) : 1000;
}
export const levelOf = (levels, theme, start) => levels?.[theme]?.level ?? start;

// Settles where about 75% are solved first time: a miss moves three times as far as a solve.
export function stepLevel(entry, { success, usedHint }, start) {
  const level = entry?.level ?? start, n = entry?.n ?? 0;
  const u = n < 10 ? 35 : 15;
  const delta = !success ? -3 * u : usedHint ? -1.5 * u : u;
  return { level: clamp(Math.round(level + delta), 600, 2200), n: n + 1 };
}

// ---------- results and spaced repetition ----------
export function schedule(p, success, usedHint, now) {
  p.attempts = (p.attempts || 0) + 1;
  p.lastResult = success ? (usedHint ? 'hint' : 'solved') : 'failed';
  p.lastSeen = now;
  p.ease = p.ease || 2.3;
  if (success && !usedHint) {
    p.successes = (p.successes || 0) + 1;
    p.reps = (p.reps || 0) + 1;
    p.interval = p.interval ? Math.round(p.interval * p.ease * 10) / 10 : 3; // learned it: send it well back
    p.ease = Math.min(3, p.ease + 0.05);
  } else {
    p.lapses = (p.lapses || 0) + 1;
    p.reps = 0;
    p.interval = success ? 1 : 0.5;
    p.ease = Math.max(1.3, p.ease - 0.2);
  }
  p.due = now + p.interval * DAY;
  return p;
}

// Everything a solve changes. `state` is { streak, bestStreak, themeLevel }.
export function applyResult(p, success, usedHint, state, start, now = Date.now()) {
  const rated = isRated(p), first = !p.attempts;
  const attempt = { puzzleId: p.id, date: now, success, usedHint, themes: p.themes, rated };
  schedule(p, success, usedHint, now);
  if (!rated) return { puzzle: p, attempt, patch: {}, streak: state.streak };
  const streak = success && !usedHint ? state.streak + 1 : 0;
  const patch = { streak, bestStreak: Math.max(state.bestStreak, streak) };
  const theme = p.themes[0];
  // Repeats are partly memory, so only a first try moves the difficulty.
  if (first && theme) patch.themeLevel = { ...state.themeLevel, [theme]: stepLevel(state.themeLevel?.[theme], { success, usedHint }, start) };
  return { puzzle: p, attempt, patch, streak };
}

// ---------- weakness ----------
export function themeNeeds(themeWeight = {}, attempts = []) {
  const maxW = Math.max(0, ...PACK_THEMES.map((t) => themeWeight[t] || 0));
  const out = {};
  for (const t of PACK_THEMES) {
    const mine = attempts.filter((a) => a.rated !== false && a.themes?.includes(t));
    const n = mine.length, solved = mine.filter((a) => a.success && !a.usedHint).length;
    const weight = themeWeight[t] || 0;
    const fail = Math.max(0, (0.75 - (solved + 2.25) / (n + 3)) / 0.75);
    const need = Math.min(1, 0.7 * (maxW ? weight / maxW : 0) + 0.6 * fail);
    const rate = n ? solved / n : null;
    const state = !n && !weight ? 'new'
      : n >= 5 && rate >= 0.75 ? (need < 0.35 ? 'strong' : 'improving')
      : need >= 0.4 ? 'weak' : n ? 'improving' : 'new';
    out[t] = { theme: t, attempts: n, solveRate: rate, weight, need, state };
  }
  return out;
}
export const needyThemes = (needs) => PACK_THEMES.filter((t) => needs[t].need > 0).sort((a, b) => needs[b].need - needs[a].need);
// No analysed game means no known weakness.
export const focusOf = (needs, analysed) => (analysed === 0 ? [] : needyThemes(needs).slice(0, 2));

// ---------- picking from the stock ----------
export function hash32(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  h = Math.imul(h ^ (h >>> 16), 2246822507);
  h = Math.imul(h ^ (h >>> 13), 3266489909);
  return (h ^ (h >>> 16)) >>> 0;
}

// Best matches first: close to the level, same phase and opening as your mistakes.
export function rankRows(rows, theme, { level, phase = -1, openings = new Set(), seed = '' }) {
  const score = (r) => Math.abs(r.rating - level) / 100
    + (hash32(seed + r.id) / 2 ** 32) * 1.5
    - (phase >= 0 && r.phase === phase ? 1.5 : 0)
    - (r.opening && openings.has(openingKey(r.opening)) ? 1 : 0)
    - (r.themes[0] === theme ? 1 : 0);
  return rows.map((r) => [score(r), r]).sort((a, b) => a[0] - b[0]).map((x) => x[1]);
}

// A function handing out the next unused puzzle of a theme: saved records first, then the pack.
export function picker({ records, rowsByTheme, prefs, needs = {}, used, now, seed }) {
  const ids = new Set(records.map((p) => p.id));
  const saved = records.filter((p) => !p.attempts && isRated(p) && isServable(p) && p.source !== 'mistake');
  const ranked = {};
  return (theme) => {
    const take = (p) => { used.add(posKey(p.fen)); ids.add(p.id); return p; };
    const s = saved.find((p) => p.themes.includes(theme) && !used.has(posKey(p.fen)));
    if (s) return take(s);
    const q = (ranked[theme] ||= rankRows(rowsByTheme[theme] || [], theme, { ...prefs(theme), seed }));
    while (q.length) {
      const r = q.shift();
      if (ids.has(`li:${r.id}`)) continue;
      const p = rowToPuzzle(r, now);
      if (p && !used.has(posKey(p.fen))) return take(p);
    }
    return null;
  };
}

// Up to `count` puzzles, alternating the two main themes, moving on to backups when they run dry.
function fromThemes(next, main, backup, count) {
  const out = [];
  let turn = 0, live = [...main], spare = backup.filter((t) => !main.includes(t));
  while (out.length < count) {
    if (!live.length) { if (!spare.length) break; live = spare.splice(0, 2); }
    const t = live[turn % live.length];
    const p = next(t);
    if (p) { out.push(p); turn++; } else live = live.filter((x) => x !== t);
  }
  return out;
}

function ownFirst(records, needs, now) {
  const need = (p) => needs[p.themes[0]]?.need || 0;
  return records.filter((p) => isOwn(p) && isRated(p) && isServable(p) && isDue(p, now) && (!p.attempts || p.lastResult === 'solved'))
    .sort((a, b) => !!a.attempts - !!b.attempts || need(b) - need(a) || b.created - a.created);
}
const missedOf = (records, now) => records.filter((p) => p.attempts && ['failed', 'hint'].includes(p.lastResult) && isRated(p) && isServable(p) && p.due <= now)
  .sort((a, b) => a.due - b.due);

function themeLists(focus, needs) {
  if (focus.length) return [focus, needyThemes(needs)];
  return [BASIC_THEMES, needyThemes(needs)];
}

/**
 * Fill today's plan up to ten without touching what is already in it.
 * items: [{ puzzle, why }]. Returns only the additions.
 */
export function extendPlan({ items = [], records, rowsByTheme, focus, needs, prefs, date, now }) {
  let room = PLAN_SIZE - items.length;
  if (room <= 0) return [];
  const used = new Set(items.map((i) => posKey(i.puzzle.fen)));
  const have = (why) => items.filter((i) => i.why === why).length;
  const add = [];
  const takeFrom = (list, why, n) => {
    for (const p of list) {
      if (n <= 0 || room <= 0) break;
      if (used.has(posKey(p.fen))) continue;
      used.add(posKey(p.fen));
      add.push({ puzzle: p, why });
      n--; room--;
    }
  };
  const own = ownFirst(records, needs, now), missed = missedOf(records, now);
  takeFrom(missed, 'missed', 2 - have('missed'));
  takeFrom(own, 'mistake', 3 - have('mistake'));
  const [main, backup] = themeLists(focus, needs);
  const next = picker({ records, rowsByTheme, prefs, used, now, seed: date });
  for (const p of fromThemes(next, main, backup, room)) { add.push({ puzzle: p, why: 'weakness' }); room--; }
  // Nothing left in stock (no pack, offline): more of your own.
  takeFrom(own, 'mistake', room);
  takeFrom(missed, 'missed', room);
  return add.sort((a, b) => hash32(date + a.puzzle.id) - hash32(date + b.puzzle.id));
}

export function pickTraining({ records, rowsByTheme, focus, needs, prefs, theme = null, size = 10, now, seed, recent = new Set() }) {
  const used = new Set();
  const match = (p) => !theme || p.themes.includes(theme);
  const out = [];
  const takeFrom = (list, n) => {
    for (const p of [...list].sort((a, b) => recent.has(a.id) - recent.has(b.id))) {
      if (n <= 0 || out.length >= size) break;
      if (!match(p) || used.has(posKey(p.fen))) continue;
      used.add(posKey(p.fen)); out.push(p); n--;
    }
  };
  const own = ownFirst(records, needs, now), missed = missedOf(records, now);
  takeFrom(missed, Math.round(size * 0.2));
  takeFrom(own, Math.round(size * 0.3));
  const [main, backup] = theme ? [[theme], []] : themeLists(focus, needs);
  const next = picker({ records, rowsByTheme, prefs, used, now, seed });
  out.push(...fromThemes(next, main, backup, size - out.length));
  takeFrom(own, size);
  takeFrom(missed, size);
  return out.sort((a, b) => hash32(seed + a.id) - hash32(seed + b.id));
}

// ---------- days ----------
export function localDate(t = Date.now()) {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function firstResult(attempts, puzzleId, date) {
  let a = null;
  for (const x of attempts) if (x.puzzleId === puzzleId && localDate(x.date) === date && (!a || x.date < a.date)) a = x;
  return !a ? null : !a.success ? 'failed' : a.usedHint ? 'hint' : 'solved';
}

export function activityDays(attempts, days, now = Date.now()) {
  const out = [], by = new Map(), t = new Date(now);
  for (let i = days - 1; i >= 0; i--) {
    const date = localDate(new Date(t.getFullYear(), t.getMonth(), t.getDate() - i, 12).getTime());
    const e = { date, count: 0, solved: 0 };
    out.push(e); by.set(date, e);
  }
  for (const a of attempts) {
    const e = by.get(localDate(a.date));
    if (!e) continue;
    e.count++;
    if (a.success && !a.usedHint) e.solved++;
  }
  return out;
}

// ---------- online top-up (Lichess puzzle API) ----------
const SLUG = { hanging: 'hangingPiece', fork: 'fork', pin: 'pin', discovered: 'discoveredAttack', mate: 'mate', back_rank: 'backRankMate', tactic: 'sacrifice', promotion: 'promotion', endgame: 'endgame', defend: 'defensiveMove' };
const DIFFICULTY = ['easiest', 'easier', 'normal', 'harder', 'hardest'];
// Without an account "normal" means about 1500, and each step is about 300 points.
export const difficultyFor = (level) => DIFFICULTY[clamp(Math.round((level - 1500) / 300), -2, 2) + 2];

// One API entry to a stock row, or null when it doesn't replay.
export function apiRow(entry) {
  try {
    const { game, puzzle } = entry;
    const sans = game.pgn.trim().split(/\s+/);
    const n = puzzle.initialPly + 1;
    if (!(n >= 1) || n > sans.length) return null;
    const c = new Chess();
    for (let i = 0; i < n - 1; i++) c.move(sans[i]);
    const fen = c.fen();
    const last = c.move(sans[n - 1]);
    const moves = [last.from + last.to + (last.promotion || ''), ...puzzle.solution];
    for (const u of puzzle.solution) if (!uciMove(c, u)) return null;
    const themes = mapThemes(puzzle.themes);
    if (!puzzle.solution.length || !themes.length) return null;
    return [puzzle.id, fen, moves.join(' '), puzzle.rating, themes.map((t) => PACK_THEMES.indexOf(t)).join(''), phaseIndex(puzzle.themes), '', game.id ? `${game.id}#${n}` : ''];
  } catch { return null; }
}

// One request at a time; stops on 429. Never throws.
export async function fetchBatches({ themes, count, level, fetch, onProgress = () => {}, known = new Set() }) {
  const rows = [];
  const list = themes.filter((t) => SLUG[t]);
  const per = Math.max(1, Math.min(50, Math.ceil(count / (list.length || 1))));
  let offline = false, error = null;
  for (let i = 0; i < list.length; i++) {
    const theme = list[i];
    let r;
    try {
      r = await fetch(`https://lichess.org/api/puzzle/batch/${SLUG[theme]}?nb=${per}&difficulty=${difficultyFor(level(theme))}`, { headers: { Accept: 'application/json' }, credentials: 'omit', referrerPolicy: 'no-referrer' });
    } catch { offline = true; error = "Couldn't reach Lichess. Check your connection."; break; }
    if (r.status === 429) { error = 'Lichess asked to slow down. Try again in a few minutes.'; break; }
    if (!r.ok) { error = `Lichess answered ${r.status}`; continue; }
    try {
      for (const e of (await r.json()).puzzles || []) {
        const row = apiRow(e);
        if (row && !known.has(row[0])) { known.add(row[0]); rows.push(row); }
      }
    } catch { error = 'Lichess sent an unreadable answer'; }
    onProgress({ done: i + 1, total: list.length, added: rows.length, theme });
  }
  return { rows, offline, error };
}
