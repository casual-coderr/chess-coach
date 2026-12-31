import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { classify, buildGame, exchangeLoss, winPct } from '../src/analysis.js';

registerHooks({
  resolve: (spec, ctx, next) => next(spec, spec.endsWith('.json') ? { ...ctx, importAttributes: { type: 'json' } } : ctx),
  load: (url, ctx, next) => next(url, url.endsWith('.json') ? { ...ctx, importAttributes: { type: 'json' } } : ctx),
});

// Five moves labelled by chess.com, with Stockfish depth-18 scores in pawns: [best, second] before the
// move for the mover, [best, second] after it for the opponent. In 1 and 4 the captured pawn is assumed.
const CASES = [
  ['Nxf4', 'brilliant', '2r1k3/5p2/2qPp1r1/p1Pn1nN1/2R2P2/P2Qp2P/1P5K/7R b - - 0 37', 'f5d6', [6.79, 6.6], [-6.81, -6.91], 'c4f4', 'd6d7'],
  ['Ne5', 'great', '3rr1k1/ppp2nb1/2n2pp1/7p/P1QPq2P/4NNP1/1P3PK1/R1BR4 b - - 0 22', 'c6e5', [0.86, 0.63], [-0.78, -3.43], 'c4e2', 'd4e5'],
  ['Nxf3', 'brilliant', '6k1/ppp2nb1/5pp1/4n2p/P3q2P/2BrNNP1/1P2QPK1/3R4 b - - 0 29', 'd3d1', [2.39, 2.29], [-2.13, -5.4], 'e2f3', 'd1d3'],
  ['Bxg7', 'brilliant', 'r3r1k1/pp1nqppb/2p4p/8/4P3/PP4P1/1BP1QPBP/3R1RK1 w - - 0 20', 'b2g7', [4.18, 2.87], [-4.24, -5.07], 'g8g7', 'h7e4'],
  ['Qxa5', 'great', '2b2rk1/2q4p/p3p3/RrNpP1p1/1P6/2Q1P3/6PP/1R4K1 b - - 0 30', 'c7a5', [5.32, 0.46], [-5.07, -5.37], 'c5d3', 'h2h4'],
];
const at = ([a, b], best, second) => ({ wpStm: winPct(a * 100), wp2Stm: winPct(b * 100), best, second });
for (const [san, want, fen, best, before, after, reply, reply2] of CASES) {
  test(`${san} is ${want}`, () => {
    const { fens, moves } = buildGame([san], fen);
    const { cls } = classify(fens, moves, [at(before, best, null), at(after, reply, reply2)]);
    assert.equal(cls[0], want);
  });
}
test('an even trade is not a sacrifice', () => {
  const { fens, moves } = buildGame(['Bxc6'], 'r1bqkbnr/1ppp1ppp/p1n5/1B2p3/4P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 0 4');
  assert.equal(classify(fens, moves, [at([0.3, 0.3], 'b5c6'), at([-0.3, -0.5], 'd7c6', 'b7c6')]).cls[0], 'best');
});
test('exchangeLoss counts defenders and pieces behind', () => {
  assert.equal(exchangeLoss('6k1/ppp2nb1/5pp1/7p/P3q2P/2BrNnP1/1P2QPK1/3R4 w - - 0 30', 'd3'), 5);
  assert.equal(exchangeLoss('4k3/8/2p5/3n4/8/8/8/3RK3 w - - 0 1', 'd5'), 0);
});
