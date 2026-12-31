import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { Engine, EnginePool, poolSize, auxEngine } from '../src/engine.js';
import { analyzeGame, shallowCount, BOOK_DEPTH, buildGame } from '../src/analysis.js';
import { warmUp, checkMove } from '../src/puzzles.js';

// Vite loads the opening book as JSON without an import attribute; node wants one.
registerHooks({
  resolve: (spec, ctx, next) => next(spec, spec.endsWith('.json') ? { ...ctx, importAttributes: { type: 'json' } } : ctx),
  load: (url, ctx, next) => next(url, url.endsWith('.json') ? { ...ctx, importAttributes: { type: 'json' } } : ctx),
});

const tick = (ms = 1) => new Promise((r) => setTimeout(r, ms));
// behave(n) for the n-th call of this engine: 'ok' | 'die' | 'hang'
function fakes(behave = () => 'ok', delay = () => 1) {
  const made = [];
  const factory = () => {
    const e = {
      id: made.length, calls: [], games: 0, dead: false,
      async newGame() { this.games++; },
      async analyze(fen, opts) {
        const n = this.calls.push({ fen, ...opts }) - 1;
        const what = behave(this.id, n);
        if (what === 'hang') return new Promise(() => {});
        await tick(delay(this.id, n));
        if (what === 'die') throw new Error('boom');
        return { lines: [{ cp: 10, pv: ['a2a3'] }, { cp: 0, pv: ['a2a4'] }] };
      },
      terminate() { this.dead = true; },
    };
    made.push(e);
    return e;
  };
  return { made, factory };
}
const range = (n) => Array.from({ length: n }, (_, i) => i);
const runsOf = (n, k = 5) => range(Math.ceil(n / k)).map((r) => range(n).slice(r * k, r * k + k));
const job = async (engine, i) => { await engine.analyze(`f${i}`); return i * 2; };
const pooled = (f, over = {}) => new EnginePool({ factory: f.factory, size: () => 3, idleMs: 20, ...over });

test('pool size follows cores, memory and the speed setting', () => {
  assert.deepEqual([1, 2, 4, 8, 16].map((hardwareConcurrency) => poolSize({ hardwareConcurrency }, 'fast')), [1, 1, 2, 3, 3]);
  assert.equal(poolSize({ hardwareConcurrency: 8, deviceMemory: 2 }, 'fast'), 2);
  assert.equal(poolSize({ hardwareConcurrency: 2, deviceMemory: 1 }, 'fast'), 1);
  assert.equal(poolSize({ hardwareConcurrency: 8 }, 'saver'), 1);
});

test('results are by item, progress only rises, odd sizes work', async () => {
  for (const n of [0, 1, 2, 7, 23, 46]) {
    const f = fakes(undefined, (id) => id * 2 + 1), seen = [];
    const res = await pooled(f).map(runsOf(n), job, { fresh: true, onDone: (k) => seen.push(k) });
    assert.deepEqual(range(n).map((i) => res.get(i)), range(n).map((i) => i * 2));
    assert.deepEqual(seen, range(n).map((i) => i + 1));
    assert.ok(f.made.length <= Math.min(3, n));
    assert.equal(f.made.reduce((s, e) => s + e.calls.length, 0), n);
    assert.ok(f.made.every((e) => e.games <= 1));
  }
});

test('idle workers take the tail of a long run', async () => {
  const f = fakes(undefined, () => 5);
  await pooled(f).map([range(12)], job);
  assert.equal(f.made.length, 3);
  assert.ok(f.made.every((e) => e.calls.length >= 2), f.made.map((e) => e.calls.length).join());
});

test('cancel stops within one position per worker', async () => {
  const f = fakes(undefined, () => 5);
  let done = 0, stop = false;
  const res = await pooled(f).map(runsOf(60), job, { cancelled: () => stop, onDone: () => { if (++done === 4) stop = true; } });
  assert.ok(res.size >= 4 && res.size <= 7, `${res.size}`);
});

test('a dying or silent worker is dropped and its positions are redone', async () => {
  for (const how of ['die', 'hang']) {
    const f = fakes((id, n) => (id === 1 && n === 2 ? how : 'ok'));
    const res = await pooled(f, { timeoutMs: 40 }).map(runsOf(31), job);
    assert.deepEqual(range(31).map((i) => res.get(i)), range(31).map((i) => i * 2));
    assert.ok(f.made[1].dead);
    assert.equal(f.made.length, 3);
  }
});

test('the last survivor finishes the job; with none left it rejects, then recovers', async () => {
  const late = fakes((id, n) => (id > 0 || n === 9 ? (id ? 'die' : 'ok') : 'ok'), (id) => (id ? 30 : 1));
  const res = await pooled(late).map(runsOf(10, 2), job);
  assert.equal(res.size, 10);
  let broken = true;
  const f = fakes(() => (broken ? 'die' : 'ok'));
  const pool = pooled(f);
  await assert.rejects(pool.map(runsOf(12), job), /could not run/);
  assert.ok(f.made.every((e) => e.dead));
  broken = false;
  assert.equal((await pool.map(runsOf(3), job)).size, 3);
});

test('a bug in the job rejects without killing workers', async () => {
  const f = fakes();
  await assert.rejects(pooled(f).map(runsOf(5), async () => { throw new Error('bug'); }), /bug/);
  assert.ok(f.made.every((e) => !e.dead));
});

test('pauses for the foreground engine and releases idle workers', async () => {
  const f = fakes();
  let busy = true;
  const run = pooled(f, { paused: () => busy, pauseMs: 2 }).map(runsOf(6), job);
  await tick(25);
  assert.equal(f.made.reduce((s, e) => s + e.calls.length, 0), 0);
  busy = false;
  assert.equal((await run).size, 6);
  await tick(50);
  assert.ok(f.made.every((e) => e.dead));
});

test('an engine whose worker errors rejects instead of hanging', async () => {
  globalThis.Worker = class { postMessage() { setTimeout(() => this.onerror?.({}), 1); } terminate() {} };
  await assert.rejects(new Engine().analyze('x'), /could not run/);
  delete globalThis.Worker;
});

test('analysis keeps order and shape, with a quick look at book positions', async () => {
  const game = { id: 'g', sans: 'e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6 h4 h5 a3 a5'.split(' ') };
  const { fens } = buildGame(game.sans);
  const f = fakes(), seen = [];
  const a = await analyzeGame(game, { pool: pooled(f), onProgress: (i, n) => seen.push(i / n) });
  assert.equal(a.pos.length, fens.length);
  assert.ok(a.pos.every((p, i) => p.turn === fens[i].split(' ')[1]));
  assert.equal(a.cls.length, game.sans.length);
  assert.deepEqual(seen, [...seen].sort((x, y) => x - y));
  const depth = new Map(f.made.flatMap((e) => e.calls).map((c) => [c.fen, c.depth]));
  const book = a.cls.findIndex((c) => c !== 'book'); // moves 0..book-1 are theory
  assert.ok(book >= 6);
  assert.deepEqual(fens.map((x) => depth.get(x)), fens.map((_, i) => (i < book ? BOOK_DEPTH : 14)));
  assert.equal(shallowCount(['a', 'b', 'c', 'd'], (x) => x === 'b' || x === 'd'), 1);
  assert.equal(await analyzeGame(game, { pool: pooled(fakes()), cancelled: () => true }), null);
});

test('warmUp does the position once; proved puzzles need no engine', async () => {
  const real = auxEngine.analyze, asked = [];
  auxEngine.analyze = async (fen) => { asked.push(fen); return { lines: [{ cp: 0, pv: ['e2e4'] }] }; };
  const fen = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
  await warmUp({ fen, kind: 'line', checked: true });
  assert.equal(asked.length, 0);
  const p = { fen, kind: 'best', solution: ['e2e4'] };
  await warmUp(p);
  await checkMove(p, fen, 'd2d4', 0);
  assert.equal(asked.length, 2);
  auxEngine.analyze = real;
});
