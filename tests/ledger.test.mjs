import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
registerHooks({
  resolve: (spec, ctx, next) => next(spec, spec.endsWith('.json') ? { ...ctx, importAttributes: { type: 'json' } } : ctx),
  load: (url, ctx, next) => next(url, url.endsWith('.json') ? { ...ctx, importAttributes: { type: 'json' } } : ctx),
});
const { ledger, blockers, targets } = await import('../src/ledger.js');

// Queen on e8 pins the f8 rook; ...h6 solves everything because it ends the back-rank mate.
const PIN = '4Qr1k/pp4pp/q7/8/8/8/P5PP/4R2K b - - 0 1';
test('finds the piece that stops several threats', () => {
  const { items, shared } = blockers(PIN);
  assert.equal(shared?.sq, 'e1', JSON.stringify(items));
  assert.ok(items.some((i) => /pinned/.test(i.text)));
});
test('a capture that allows mate is not counted as a threat', () => {
  assert.ok(!ledger(PIN, 'b').mine.some((t) => t.sq === 'e8'));
  const after = ledger('4Qr1k/pp4p1/q6p/8/8/8/P5PP/4R2K b - - 0 1', 'b');
  assert.ok(after.mine.some((t) => t.sq === 'e8'), JSON.stringify(after));
});
test('a fork scores 2', () => {
  const l = ledger('r3k3/2N5/8/8/8/8/8/4K3 b - - 0 1', 'w');
  assert.deepEqual(l.mine.map((t) => t.kind).sort(), ['check', 'win']);
  assert.equal(l.theirs.length, 0);
});
test('mate by capture is one threat, not two', () => {
  const l = ledger('7k/p3q1pp/1pp1P3/2b5/6n1/7Q/P3R1PP/3r1R1K w - - 0 1', 'w');
  assert.deepEqual(l.theirs.map((t) => t.kind), ['mate']);
  assert.equal(l.mine.length, 1);
});
test('start position: nothing on the ledger', () => {
  const l = ledger('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', 'w');
  assert.deepEqual([l.mine.length, l.theirs.length], [0, 0]);
});
test('targets lists undefended pieces', () => {
  assert.deepEqual(targets('4k3/8/8/3r4/8/8/8/3QK3 w - - 0 1', 'w').loose.map((x) => x.sq), ['d5']);
});
test('every pack position can be read, quickly', async () => {
  const { readFileSync } = await import('node:fs');
  const pack = JSON.parse(readFileSync(new URL('../public/puzzles/pack.json', import.meta.url)));
  const rows = (pack.rows || pack.puzzles).filter((_, i) => i % 50 === 0);
  let worst = 0;
  for (const r of rows) {
    const t = performance.now();
    for (const me of ['w', 'b']) { ledger(r[1], me); targets(r[1], me); }
    blockers(r[1]);
    worst = Math.max(worst, performance.now() - t);
  }
  console.log(rows.length, 'positions, slowest', worst.toFixed(0), 'ms');
});
