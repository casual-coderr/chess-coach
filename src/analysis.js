// Runs Stockfish over every position of a game and classifies each move
// (Brilliant, Great, Best, Excellent, Good, Book, Inaccuracy, Mistake, Miss, Blunder).
//
// Model: the engine score is turned into a win probability (lichess formula), and a move is
// judged by how much win probability it gives away compared with the engine's best move —
// the same "expected points lost" idea chess.com describes for its own classifications.
import { Chess } from './chess.js';
import { isBookPosition, openingName, loadBook } from './openings.js';
import { enginePool } from './engine.js';

export const VAL = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
export const winPct = (cp) => 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * cp)) - 1);
export const moveAccuracy = (loss) => Math.max(0, Math.min(100, 103.1668 * Math.exp(-0.04354 * loss) - 3.1669));

export function lineWp(line) {
  if (!line) return null;
  if (line.mate != null) return line.mate > 0 ? 100 : 0;
  return winPct(line.cp);
}

export function buildGame(sans, startFen) {
  const c = startFen ? new Chess(startFen) : new Chess();
  const fens = [c.fen()];
  const moves = [];
  for (const san of sans) {
    const m = c.move(san);
    moves.push({ from: m.from, to: m.to, san: m.san, color: m.color, piece: m.piece, captured: m.captured, promotion: m.promotion, flags: m.flags });
    fens.push(c.fen());
  }
  return { fens, moves };
}

export function nonPawnMaterial(chess) {
  let n = 0;
  for (const row of chess.board()) for (const p of row) if (p && p.type !== 'p' && p.type !== 'k') n += VAL[p.type];
  return n;
}

export function phaseOf(fen, ply) {
  const npm = nonPawnMaterial(new Chess(fen));
  if (npm <= 26) return 'endgame';
  if (ply <= 24 && npm >= 54) return 'opening';
  return 'middlegame';
}

// Evaluate one position. Mates and draws are settled without the engine.
export async function evalPosition(engine, fen, depth, multiPV = 2) {
  const c = new Chess(fen);
  const turn = c.turn();
  let p;
  if (c.isCheckmate()) p = { terminal: 'mate', wpStm: 0, eval: { mate: 0 } };
  else if (c.isStalemate() || c.isInsufficientMaterial()) p = { terminal: 'draw', wpStm: 50, eval: { cp: 0 } };
  else {
    const res = await engine.analyze(fen, { depth, multiPV });
    const [l1, l2] = res.lines;
    p = {
      wpStm: lineWp(l1) ?? 50,
      wp2Stm: lineWp(l2),
      eval: l1 ? (l1.mate != null ? { mate: l1.mate } : { cp: l1.cp }) : { cp: 0 },
      best: l1?.pv?.[0] || res.bestmove,
      pv: (l1?.pv || []).slice(0, 12),
      second: l2?.pv?.[0] || null,
    };
  }
  p.turn = turn;
  p.wpW = turn === 'w' ? p.wpStm : 100 - p.wpStm;
  const sgn = turn === 'w' ? 1 : -1;
  p.evalW = p.terminal === 'mate'
    ? { mateDone: turn === 'w' ? 'b' : 'w' }
    : p.eval.mate != null ? { mate: p.eval.mate * sgn } : { cp: p.eval.cp * sgn };
  return p;
}

// Largest material a side stands to lose to a single capture (rough static exchange).
export function maxHanging(chess, color) {
  const o = color === 'w' ? 'b' : 'w';
  let worst = 0, sq = null;
  for (const row of chess.board()) for (const pc of row) {
    if (!pc || pc.color !== color || pc.type === 'k') continue;
    const v = VAL[pc.type];
    const atk = chess.attackers(pc.square, o);
    if (!atk.length) continue;
    const def = chess.attackers(pc.square, color);
    const atkVals = atk.map((s) => chess.get(s).type).filter((t) => t !== 'k' || !def.length).map((t) => (t === 'k' ? 0 : VAL[t]));
    if (!atkVals.length) continue;
    const minAtk = Math.min(...atkVals);
    const risk = def.length ? Math.max(0, v - minAtk) : v;
    if (risk > worst) { worst = risk; sq = pc.square; }
  }
  return { value: worst, sq };
}

// What `sq`'s owner loses if the other side starts capturing there and both sides stop when it
// suits them. Uses legal moves, so pins, kings and pieces lined up behind each other all count.
export function exchangeLoss(fen, sq) {
  const c = new Chess(fen);
  const target = c.get(sq);
  if (!target || target.color === c.turn()) return 0;
  const caps = c.moves({ verbose: true }).filter((m) => m.to === sq && m.captured);
  if (!caps.length) return 0;
  const m = caps.reduce((x, y) => (VAL[y.piece] < VAL[x.piece] ? y : x));
  c.move({ from: m.from, to: m.to, promotion: m.promotion });
  return Math.max(0, VAL[target.type] - exchangeLoss(c.fen(), sq));
}

// The worst such loss over all pieces of the side that is NOT to move, and every square losing at least `min`.
function offered(fen, min = 2) {
  const c = new Chess(fen);
  const squares = new Set(c.moves({ verbose: true }).filter((m) => m.captured && m.captured !== 'p').map((m) => m.to));
  let worst = 0;
  const at = [];
  for (const sq of squares) {
    const v = exchangeLoss(fen, sq);
    worst = Math.max(worst, v);
    if (v >= min) at.push(sq);
  }
  return { worst, at };
}

// Does the move give up a piece (net of what it captured)? Returns the squares on offer, or null.
function sacrificeOf(fenBefore, fenAfter, move) {
  const gained = move.captured ? VAL[move.captured] : 0;
  const { worst, at } = offered(fenAfter, gained + 2);
  if (!at.length) return null;
  let before = 0; // already hanging before the move? Then nothing new was offered.
  if (!new Chess(fenBefore).inCheck()) {
    const f = fenBefore.split(' ');
    f[1] = f[1] === 'w' ? 'b' : 'w'; f[3] = '-';
    try { before = offered(f.join(' ')).worst; } catch { /* not a legal position with the turn swapped */ }
  }
  return worst > before ? at : null;
}

// A real sacrifice can be accepted: taking is the opponent's best reply, or close to it. If taking
// simply loses at once, the piece was never on offer and the move is "great", not "brilliant".
function canAccept(after, move, at) {
  const takes = (uci) => !!uci && (uci.slice(2, 4) === move.to || at.includes(uci.slice(2, 4)));
  return takes(after.best) || (takes(after.second) && after.wp2Stm != null && after.wpStm - after.wp2Stm <= 10);
}

// Raise this when the labelling rules change: saved games are then relabelled without the engine.
export const LABEL_RULES = 2;

export function classify(fens, moves, pos) {
  const cls = [];
  const loss = [];
  let inBook = true;
  for (let i = 0; i < moves.length; i++) {
    const m = moves[i];
    const before = pos[i], after = pos[i + 1];
    const wpBest = before.wpStm;
    const wpPlayed = 100 - after.wpStm;
    const l = Math.max(0, wpBest - wpPlayed);
    loss.push(l);

    if (inBook && isBookPosition(fens[i + 1])) { cls.push('book'); continue; }
    inBook = false;

    const uci = m.from + m.to + (m.promotion || '');
    const isBest = uci === before.best || l < 0.3;
    let c;
    if (isBest) c = 'best';
    else if (l <= 2) c = 'excellent';
    else if (l <= 5) c = 'good';
    else if (l <= 10) c = 'inaccuracy';
    else if (l <= 20) c = 'mistake';
    else c = 'blunder';

    // Upgrades for top moves
    if ((isBest || l <= 2.5) && after.terminal !== 'mate') {
      const legalCount = new Chess(fens[i]).moves().length;
      const already = before.wp2Stm ?? wpBest; // how good things were without this move
      const at = legalCount > 1 && wpPlayed >= 50 && already < 97 ? sacrificeOf(fens[i], fens[i + 1], m) : null;
      if (at && canAccept(after, m, at)) c = 'brilliant';
      else if (at && isBest) c = 'great';
      else if (isBest && legalCount > 1 && before.wp2Stm != null && wpBest - before.wp2Stm >= 15 && before.wp2Stm < 80) {
        const prev = moves[i - 1];
        const obviousRecapture = prev && prev.captured && m.captured && prev.to === m.to;
        if (!obviousRecapture) c = 'great';
      }
    }

    // Miss: the opponent just erred and the reply handed the chance back.
    if ((c === 'mistake' || c === 'blunder' || c === 'inaccuracy') && i > 0) {
      const prevLoss = loss[i - 1];
      const wpBeforeOppErr = 100 - pos[i - 1].wpStm;
      if (prevLoss >= 10 && wpPlayed <= wpBest - 10 && wpPlayed >= wpBeforeOppErr - 5) c = 'miss';
    }
    cls.push(c);
  }
  return { cls, loss };
}

export function accuracySummary(moves, cls, loss) {
  const acc = { w: [], b: [] };
  const counts = { w: {}, b: {} };
  moves.forEach((m, i) => {
    acc[m.color].push(cls[i] === 'book' ? 100 : moveAccuracy(loss[i]));
    counts[m.color][cls[i]] = (counts[m.color][cls[i]] || 0) + 1;
  });
  const agg = (a) => {
    if (!a.length) return null;
    const mean = a.reduce((s, x) => s + x, 0) / a.length;
    const harm = a.length / a.reduce((s, x) => s + 1 / Math.max(x, 5), 0);
    return (mean + harm) / 2;
  };
  return { acc: { w: agg(acc.w), b: agg(acc.b) }, counts, moveAcc: moves.map((m, i) => (cls[i] === 'book' ? 100 : moveAccuracy(loss[i]))) };
}

export const BOOK_DEPTH = 8;
const RUN = 5; // consecutive positions per worker turn, so they share its hash

// Positions before this index are opening theory with theory following: a quick look is enough.
// The last book position and everything after it get the full depth.
export function shallowCount(fens, inBook = isBookPosition) {
  let n = 0;
  while (n + 1 < fens.length && inBook(fens[n + 1])) n++;
  return n;
}

// Full analysis of a stored game.
export async function analyzeGame(game, { depth = 14, onProgress = () => {}, cancelled = () => false, pool = enginePool } = {}) {
  const { fens, moves } = buildGame(game.sans, game.startFen);
  await loadBook();
  const shallow = shallowCount(fens);
  const indexes = fens.map((_, i) => i);
  const runs = [];
  for (let i = 0; i < indexes.length; i += RUN) runs.push(indexes.slice(i, i + RUN));
  onProgress(0, fens.length);
  const found = await pool.map(runs, (engine, i) => evalPosition(engine, fens[i], i < shallow ? Math.min(BOOK_DEPTH, depth) : depth, 2), {
    fresh: true, cancelled, onDone: (n) => onProgress(n, fens.length),
  });
  if (cancelled()) return null;
  const pos = indexes.map((i) => found.get(i));
  const { cls, loss } = classify(fens, moves, pos);
  const sum = accuracySummary(moves, cls, loss);
  return {
    gameId: game.id, depth, created: Date.now(),
    pos, cls, loss, ...sum, rules: LABEL_RULES,
    opening: openingName(fens.slice(1)),
    phases: fens.slice(1).map((f, i) => phaseOf(fens[i], i)),
  };
}

// Bring a saved analysis up to today's labelling rules from its stored engine results.
export async function relabel(game, a) {
  const { fens, moves } = buildGame(game.sans, game.startFen);
  await loadBook();
  const { cls, loss } = classify(fens, moves, a.pos);
  return { ...a, cls, loss, ...accuracySummary(moves, cls, loss), rules: LABEL_RULES };
}
