import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as L from '../src/logic.js';
import { Chess } from '../src/chess.js';
import { buildPack } from '../scripts/build-pack.mjs';
import { checkMove } from '../src/puzzles.js';

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const NOW = new Date(2026, 11, 28, 12).getTime();
const row = (id, over = {}) => ({ id, fen: START, moves: 'e2e4 e7e5', rating: 1000, phase: 1, themes: ['fork'], opening: null, url: null, ...over });
// Distinct positions: a different waiting move for each.
const FIRST = ['a2a3', 'a2a4', 'b2b3', 'b2b4', 'c2c3', 'c2c4', 'd2d3', 'd2d4', 'e2e3', 'e2e4', 'f2f3', 'f2f4', 'g2g3', 'g2g4', 'h2h3', 'h2h4', 'b1a3', 'b1c3', 'g1f3', 'g1h3'];
const REPLY = ['a7a6', 'b7b6', 'c7c6', 'd7d6', 'e7e6'];
const stock = (theme, k, from) => Array.from({ length: k }, (_, i) => {
  const a = FIRST[(from + i) % 20], b = REPLY[Math.floor((from + i) / 20)];
  const c = new Chess(); c.move({ from: a.slice(0, 2), to: a.slice(2) }); c.move({ from: b.slice(0, 2), to: b.slice(2) });
  return row(`${theme}${i}`, { fen: c.fen(), moves: `${FIRST.find((m) => m !== a && c.moves({ verbose: true }).some((v) => v.from + v.to === m))} e7e5`, themes: [theme] });
});

test('Lichess themes map to app themes, specific motifs first', () => {
  assert.deepEqual(L.mapThemes(['endgame', 'fork', 'short']), ['fork', 'endgame']);
  assert.deepEqual(L.mapThemes(['skewer']), ['pin']);
  assert.deepEqual(L.mapThemes(['doubleCheck']), ['discovered']);
  assert.deepEqual(L.mapThemes(['backRankMate', 'mate', 'mateIn2']), ['back_rank', 'mate']);
  assert.deepEqual(L.mapThemes(['smotheredMate']), ['mate']);
  assert.deepEqual(L.mapThemes(['advancedPawn', 'rookEndgame']), ['promotion', 'endgame']);
  assert.deepEqual(L.mapThemes(['sacrifice', 'defensiveMove']), ['defend', 'tactic']);
  assert.deepEqual(L.mapThemes(['crushing', 'middlegame', 'long']), []);
});

test('a row becomes a puzzle with the first move applied', () => {
  const p = L.rowToPuzzle(L.decodeRow(['abc', START, 'e2e4 e7e5 g1f3', 1234, '29', 0, 0, 'xyz/black#3'], ['Kings_Pawn']), NOW);
  assert.equal(p.id, 'li:abc');
  assert.equal(p.side, 'b');
  assert.match(p.fen, /^rnbqkbnr\/pppppppp\/8\/8\/4P3/);
  assert.deepEqual(p.intro, { fen: START, uci: 'e2e4', san: 'e4' });
  assert.deepEqual(p.solution, ['e7e5', 'g1f3']);
  assert.deepEqual(p.themes, ['fork', 'endgame']);
  assert.equal(p.url, 'https://lichess.org/xyz/black#3');
  assert.ok(p.rated && p.checked && p.source === 'lichess');
  assert.equal(L.rowToPuzzle(row('bad', { moves: 'e2e5 e7e5' })), null);
});

test('build-pack filters, samples and is repeatable', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pack-'));
  const line = (id, rating, dev, pop, plays, themes) => `${id},${START},e2e4 e7e5,${rating},${dev},${pop},${plays},${themes},https://lichess.org/g${id}#1,Kings_Pawn_Game Kings_Pawn_Game_Leonardis,`;
  writeFileSync(join(dir, 'in.csv'), ['PuzzleId,FEN,Moves,Rating,RatingDeviation,Popularity,NbPlays,Themes,GameUrl,OpeningTags,DailyDate',
    line('ok1', 1000, 80, 95, 900, 'fork middlegame'), line('ok2', 1500, 80, 95, 900, 'pin endgame'),
    line('low', 500, 80, 95, 900, 'fork'), line('dev', 1000, 99, 95, 900, 'fork'), line('pop', 1000, 80, 50, 900, 'fork'),
    line('few', 1000, 80, 95, 10, 'fork'), line('non', 1000, 80, 95, 900, 'short')].join('\n'));
  const a = await buildPack(join(dir, 'in.csv'), join(dir, 'a.json'));
  await buildPack(join(dir, 'in.csv'), join(dir, 'b.json'));
  const pack = JSON.parse(readFileSync(join(dir, 'a.json')));
  assert.equal(a.rows, 2);
  assert.equal(readFileSync(join(dir, 'a.json'), 'utf8'), readFileSync(join(dir, 'b.json'), 'utf8'));
  const r = L.decodeRow(pack.rows[0], pack.openings);
  assert.deepEqual([r.id, r.themes, r.phase, r.opening, r.url], ['ok1', ['fork'], 1, 'Kings_Pawn_Game', 'https://lichess.org/gok1#1']);
  rmSync(dir, { recursive: true, force: true });
});

// A fake engine: answers in order.
const engine = (...answers) => async () => ({ lines: answers.shift() });
const only = (pv) => [{ cp: 600, pv: [pv] }, { cp: 0, pv: ['a2a3'] }];
const close = (pv) => [{ cp: 600, pv: [pv] }, { cp: 500, pv: ['a2a3'] }];
const SOL = ['e2e4', 'e7e5', 'g1f3', 'b8c6', 'f1c4'];

test('the solution is cut where a move stops being the only good one', async () => {
  assert.deepEqual((await L.strictSolution(START, SOL, engine(only('e2e4'), only('g1f3'), only('f1c4')))).solution, SOL);
  assert.deepEqual((await L.strictSolution(START, SOL, engine(only('e2e4'), close('g1f3')))).solution, ['e2e4']);
  assert.deepEqual((await L.strictSolution(START, SOL, engine(close('e2e4')))).solution, []);
  const other = await L.strictSolution(START, SOL, engine(only('d2d4')));
  assert.deepEqual([other.solution, other.best], [[], 'd2d4']);
  // 0.35 of the 0-100 scale: a gap just under it fails.
  assert.deepEqual((await L.strictSolution(START, ['e2e4'], engine([{ cp: 200, pv: ['e2e4'] }, { cp: -100, pv: ['a2a3'] }]))).solution, []);
});

test('mate in one passes even with several mates; an only legal move passes', async () => {
  const fen = '6k1/5ppp/8/8/8/8/8/RR4K1 w - - 0 1';
  const mates = engine([{ mate: 1, pv: ['a1a8'] }, { mate: 1, pv: ['b1b8'] }]);
  assert.deepEqual((await L.strictSolution(fen, ['b1b8'], mates)).solution, ['b1b8']);
  const forced = '7k/8/8/8/8/8/1r6/K7 w - - 0 1'; // Kxb2 is the only move
  assert.deepEqual((await L.strictSolution(forced, ['a1b2'], async () => assert.fail('no engine needed'))).solution, ['a1b2']);
  await assert.rejects(L.strictSolution(START, ['e2e4'], engine([])));
});

test('failed checks: own mistakes become practice, the rest are retired', () => {
  const none = { solution: [], best: 'd2d4' };
  const m = L.applyCheck({ source: 'mistake', kind: 'line', solution: ['e2e4', 'e7e5', 'g1f3'] }, none);
  assert.deepEqual([m.kind, m.rated, m.solution], ['best', false, ['d2d4']]);
  assert.equal(L.applyCheck({ source: 'flip', kind: 'line', solution: ['e2e4'] }, none).retired, true);
  assert.equal(L.applyCheck({ source: 'game', kind: 'line', solution: ['e2e4'] }, { solution: ['e2e4'] }).checked, true);
});

test('a checked puzzle accepts only its answer', async () => {
  const p = { kind: 'line', checked: true, solution: ['e2e4'] };
  assert.equal((await checkMove(p, START, 'e2e4', 0)).ok, true);
  assert.equal((await checkMove(p, START, 'd2d4', 0)).ok, false);
});

test('hidden difficulty steps', () => {
  const at = (n, success, usedHint = false) => L.stepLevel({ level: 1000, n }, { success, usedHint }).level - 1000;
  assert.deepEqual([at(0, true), at(0, false), at(0, true, true)], [35, -105, -52]);
  assert.deepEqual([at(10, true), at(10, false)], [15, -45]);
  assert.equal(L.stepLevel({ level: 610, n: 20 }, { success: false }).level, 600);
  assert.equal(L.startLevel([]), 1000);
  assert.equal(L.startLevel([{ date: 1, userColor: 'w', whiteElo: 900 }, { date: 2, userColor: 'b', blackElo: 2500 }]), 2000);
});

test('unrated puzzles schedule and log but change no streak or level', () => {
  const state = { streak: 4, bestStreak: 9, themeLevel: {} };
  const r = L.applyResult({ kind: 'best', themes: ['defend'], attempts: 0 }, false, false, state, 1000, NOW);
  assert.deepEqual([r.streak, r.patch, r.attempt.rated, r.attempt.success], [4, {}, false, false]);
  assert.equal(r.puzzle.due, NOW + 0.5 * L.DAY);
  const rated = L.applyResult({ kind: 'line', themes: ['fork'], attempts: 0 }, true, false, state, 1000, NOW);
  assert.deepEqual([rated.streak, rated.patch.themeLevel.fork], [5, { level: 1035, n: 1 }]);
  assert.equal(L.applyResult({ kind: 'line', themes: ['fork'], attempts: 1 }, true, false, state, 1000, NOW).patch.themeLevel, undefined);
  assert.equal(L.isRated({ kind: 'safe', rated: true }), false);
});

function world() {
  const own = (i, over = {}) => ({ ...L.rowToPuzzle(row(`o${i}`, { themes: ['pin'] })), id: `own${i}`, source: 'mistake', fen: `${8 - i}k/8/8/8/8/8/8/K7 w - - 0 1`, created: i, ...over });
  const records = [own(1), own(2), own(3), own(4),
    own(5, { id: 'miss1', attempts: 1, lastResult: 'failed', due: NOW - 1 }), own(6, { id: 'miss2', attempts: 1, lastResult: 'hint', due: NOW - 2 }),
    own(7, { id: 'later', attempts: 1, lastResult: 'failed', due: NOW + L.DAY })];
  const rowsByTheme = { fork: stock('fork', 20, 0), hanging: stock('hanging', 20, 20), tactic: stock('tactic', 20, 40) };
  const needs = L.themeNeeds({ fork: 2, hanging: 1 }, []);
  return { records, rowsByTheme, needs, focus: L.focusOf(needs, 5), prefs: () => ({ level: 1000 }), now: NOW, date: '2026-12-28' };
}

test('the daily ten has the mix, no duplicates, and stays put', () => {
  const w = world();
  assert.deepEqual(w.focus, ['fork', 'hanging']);
  const plan = L.extendPlan({ ...w, items: [] });
  const count = (why) => plan.filter((i) => i.why === why).length;
  assert.deepEqual([plan.length, count('mistake'), count('weakness'), count('missed')], [10, 3, 5, 2]);
  assert.equal(new Set(plan.map((i) => L.posKey(i.puzzle.fen))).size, 10);
  assert.ok(plan.every((i) => i.puzzle.id !== 'later'));
  assert.ok(plan.filter((i) => i.why === 'weakness').every((i) => ['fork', 'hanging'].includes(i.puzzle.themes[0])));
  assert.deepEqual(L.extendPlan({ ...w, items: [] }).map((i) => i.puzzle.id), plan.map((i) => i.puzzle.id));
  assert.deepEqual(L.extendPlan({ ...w, items: plan }), []);
  const short = L.extendPlan({ ...w, items: [], rowsByTheme: {}, records: w.records.slice(0, 2) });
  assert.equal(short.length, 2);
  assert.equal(L.extendPlan({ ...w, items: short, records: w.records.slice(0, 2) }).length, 8);
});

test('before any analysed game: basic themes, no focus', () => {
  const w = world();
  assert.deepEqual(L.focusOf(L.themeNeeds({ fork: 2 }, []), 0), []);
  const plan = L.extendPlan({ ...w, items: [], records: [], focus: [], needs: L.themeNeeds({}, []) });
  assert.ok(plan.length === 10 && plan.every((i) => L.BASIC_THEMES.includes(i.puzzle.themes[0])));
});

test('training sets stay inside the theme and never serve early repeats', () => {
  const w = world();
  const set = L.pickTraining({ ...w, theme: 'pin', seed: 's' });
  assert.ok(set.length === 6 && set.every((p) => p.themes.includes('pin') && p.id !== 'later'));
});

test('activity covers every local day; plan results use the first try', () => {
  const at = (d, h, over = {}) => ({ puzzleId: 'a', date: new Date(2026, 11, d, h).getTime(), success: true, usedHint: false, ...over });
  const list = [at(26, 23), at(28, 9, { success: false }), at(28, 10)];
  assert.deepEqual(L.activityDays(list, 3, NOW), [{ date: '2026-12-26', count: 1, solved: 1 }, { date: '2026-12-27', count: 0, solved: 0 }, { date: '2026-12-28', count: 2, solved: 1 }]);
  assert.equal(L.firstResult(list, 'a', '2026-12-28'), 'failed');
  assert.equal(L.firstResult(list, 'a', '2026-12-27'), null);
});

const apiEntry = (over = {}) => ({ game: { id: 'g1', pgn: 'e4 e5 Nf3' }, puzzle: { id: 'p1', initialPly: 2, rating: 1100, solution: ['b8c6'], themes: ['fork', 'opening'], ...over } });
const reply = (status, body) => ({ status, ok: status < 400, json: async () => body });

test('top-up parses the API, drops bad rows and stops on 429', async () => {
  const urls = [];
  const res = await L.fetchBatches({
    themes: ['fork', 'pin', 'mate'], count: 200, level: () => 900,
    fetch: async (u) => { urls.push(u); return urls.length === 1 ? reply(200, { puzzles: [apiEntry(), apiEntry({ id: 'bad', solution: ['a1a8'] })] }) : reply(429); },
  });
  assert.equal(urls.length, 2);
  assert.equal(urls[0], 'https://lichess.org/api/puzzle/batch/fork?nb=50&difficulty=easiest');
  assert.equal(res.rows.length, 1);
  assert.match(res.error, /slow down/);
  const p = L.rowToPuzzle(L.decodeRow(res.rows[0]));
  assert.deepEqual([p.intro.san, p.solution, p.side, p.url], ['Nf3', ['b8c6'], 'b', 'https://lichess.org/g1#3']);
  const off = await L.fetchBatches({ themes: ['fork'], count: 5, level: () => 1500, fetch: async () => { throw new Error('x'); } });
  assert.deepEqual([off.offline, off.rows.length], [true, 0]);
});
