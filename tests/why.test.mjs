import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
registerHooks({
  resolve: (spec, ctx, next) => next(spec, spec.endsWith('.json') ? { ...ctx, importAttributes: { type: 'json' } } : ctx),
  load: (url, ctx, next) => next(url, url.endsWith('.json') ? { ...ctx, importAttributes: { type: 'json' } } : ctx),
});
const { whyWorks, whyNot } = await import('../src/why.js');
const { Chess } = await import('../src/chess.js');
const FEN = 'r1b2rk1/p5pp/1npbB3/8/3P1p1q/1P2Q1N1/P3NPPP/R4RK1 b - - 0 18';
const uci = (fen, sans) => { const c = new Chess(fen); return sans.split(' ').map((s) => { const m = c.move(s); return m.from + m.to; }); };

test('stepping out of check keeps the threats and wins a bishop for two pawns', () => {
  const [first, ...pv] = uci(FEN, 'Kh8 Qe4 Bxe6 Qxe6 fxg3 fxg3 Qe7 Qxe7 Bxe7');
  const w = whyWorks(FEN, first, { pv, cp: -461, mate: null });
  assert.match(w.text, /steps out of check and leaves you threatening .*queen on e3/);
  assert.match(w.text, /If they try Qxd6, you have Qxh2 mate/);
  assert.match(w.text, /with a bishop against two pawns/);
});
test('the capture runs into a check and ends two pawns down', () => {
  const [first, ...pv] = uci(FEN, 'Bxe6 Qxe6+ Rf7 Qxd6 fxg3 hxg3 Qe7 Qxe7 Rxe7');
  const w = whyNot(FEN, first, { pv, cp: 373, mate: null });
  assert.match(w.text, /Qxe6\+, taking your bishop with check/);
  assert.match(w.text, /no time for your own threats/);
  assert.match(w.text, /Qxd6 takes your bishop/);
  assert.match(w.text, /You finish two pawns down/);
});
test('allowing mate is said plainly', () => {
  const fen = 'rnbqkbnr/pppp1ppp/8/4p3/8/5P2/PPPPP1PP/RNBQKBNR w KQkq - 0 2';
  assert.equal(whyNot(fen, 'g2g4', { pv: ['d8h4'], mate: 1 }).text, 'It allows Qh4 mate.');
});
