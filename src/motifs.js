// Tactical pattern detection on top of chess.js: what does an engine line actually do?
// Used by the coach (explain a blunder), the weakness model (tag it) and the puzzle maker.
import { Chess } from './chess.js';
import { VAL } from './analysis.js';

const FILES = 'abcdefgh';
export const PIECE_NAME = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };
const opp = (c) => (c === 'w' ? 'b' : 'w');
const sqXY = (sq) => [sq.charCodeAt(0) - 97, +sq[1] - 1];
const xySq = (x, y) => (x >= 0 && x < 8 && y >= 0 && y < 8 ? FILES[x] + (y + 1) : null);

export function uciMove(chess, uci) {
  try { return chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] || 'q' }); } catch { return null; }
}

export function uciToSan(fen, uci) {
  const m = uciMove(new Chess(fen), uci);
  return m ? m.san : uci;
}

export function boardMap(chess) {
  const map = {};
  for (const row of chess.board()) for (const p of row) if (p) map[p.square] = { type: p.type, color: p.color };
  return map;
}

const DIRS = {
  b: [[1, 1], [1, -1], [-1, 1], [-1, -1]],
  r: [[1, 0], [-1, 0], [0, 1], [0, -1]],
};
DIRS.q = [...DIRS.b, ...DIRS.r];
const KN = [[1, 2], [2, 1], [-1, 2], [-2, 1], [1, -2], [2, -1], [-1, -2], [-2, -1]];
const KG = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];

// Squares a piece on `sq` attacks, given the board map.
export function attacksFrom(map, sq) {
  const p = map[sq];
  if (!p) return [];
  const [x, y] = sqXY(sq);
  const out = [];
  if (p.type === 'p') {
    const dy = p.color === 'w' ? 1 : -1;
    for (const dx of [-1, 1]) { const s = xySq(x + dx, y + dy); if (s) out.push(s); }
  } else if (p.type === 'n' || p.type === 'k') {
    for (const [dx, dy] of p.type === 'n' ? KN : KG) { const s = xySq(x + dx, y + dy); if (s) out.push(s); }
  } else {
    for (const [dx, dy] of DIRS[p.type]) {
      let cx = x + dx, cy = y + dy, s;
      while ((s = xySq(cx, cy))) { out.push(s); if (map[s]) break; cx += dx; cy += dy; }
    }
  }
  return out;
}

const defended = (chess, sq, color) => chess.attackers(sq, color).length > 0;

// Enemy pieces worth attacking from `sq`: the king, anything more valuable than the attacker,
// or anything undefended.
function targetsFrom(chess, map, sq) {
  const me = map[sq];
  if (!me) return [];
  const out = [];
  for (const t of attacksFrom(map, sq)) {
    const tp = map[t];
    if (!tp || tp.color === me.color) continue;
    if (tp.type === 'k' || VAL[tp.type] > VAL[me.type] || (!defended(chess, t, tp.color) && tp.type !== 'p')) out.push({ sq: t, type: tp.type });
  }
  return out;
}

export function detectFork(chess, sq) {
  const map = boardMap(chess);
  const me = map[sq];
  if (!me) return null;
  const t = targetsFrom(chess, map, sq);
  const valuable = t.filter((x) => x.type !== 'p');
  if (valuable.length >= 2) return { motif: 'fork', piece: me.type, sq, targets: valuable };
  return null;
}

// Pins and skewers created by the slider on `sq`.
export function detectLine(chess, sq) {
  const map = boardMap(chess);
  const me = map[sq];
  if (!me || !DIRS[me.type]) return null;
  const [x, y] = sqXY(sq);
  for (const [dx, dy] of DIRS[me.type]) {
    let cx = x + dx, cy = y + dy, s;
    const hit = [];
    while ((s = xySq(cx, cy)) && hit.length < 2) {
      if (map[s]) hit.push({ sq: s, ...map[s] });
      if (hit.length && hit[0].color === me.color) break;
      cx += dx; cy += dy;
    }
    if (hit.length < 2) continue;
    const [a, b] = hit;
    if (a.color === me.color || b.color === me.color) continue;
    const va = a.type === 'k' ? 100 : VAL[a.type], vb = b.type === 'k' ? 100 : VAL[b.type];
    if (vb > va && va < VAL[me.type] + 3 && (b.type === 'k' || vb >= 5)) {
      return { motif: 'pin', piece: me.type, sq, front: a, back: b, absolute: b.type === 'k' };
    }
    if (va > vb && b.type !== 'p' && (a.type === 'k' || va >= 5)) {
      return { motif: 'skewer', piece: me.type, sq, front: a, back: b };
    }
  }
  return null;
}

// Did moving a piece uncover an attack by another piece (a discovered attack or check)?
export function detectDiscovered(before, after, move) {
  const mb = boardMap(before), ma = boardMap(after);
  const color = move.color;
  for (const [sq, p] of Object.entries(ma)) {
    if (p.color !== color || sq === move.to || !DIRS[p.type]) continue;
    const was = new Set(attacksFrom(mb, sq));
    for (const t of attacksFrom(ma, sq)) {
      if (was.has(t)) continue;
      const tp = ma[t];
      if (!tp || tp.color === color) continue;
      if (tp.type === 'k' || VAL[tp.type] >= 5 || (VAL[tp.type] > VAL[p.type]) || !defended(after, t, tp.color)) {
        if (tp.type === 'p') continue;
        return { motif: 'discovered', piece: p.type, sq, target: { sq: t, type: tp.type }, check: tp.type === 'k', mover: move.piece };
      }
    }
  }
  return null;
}

function kingSq(chess, color) {
  for (const row of chess.board()) for (const p of row) if (p && p.type === 'k' && p.color === color) return p.square;
  return null;
}

export function matePattern(chess, lastMove) {
  const loser = chess.turn();
  const ksq = kingSq(chess, loser);
  if (!ksq || !lastMove) return 'mate';
  const backRank = loser === 'w' ? '1' : '8';
  if (ksq[1] === backRank && (lastMove.piece === 'r' || lastMove.piece === 'q') && lastMove.to[1] === backRank) return 'back_rank';
  if (lastMove.piece === 'n') {
    const map = boardMap(chess);
    const [x, y] = sqXY(ksq);
    const boxed = KG.every(([dx, dy]) => { const s = xySq(x + dx, y + dy); return !s || (map[s] && map[s].color === loser); });
    if (boxed) return 'smothered';
  }
  return 'mate';
}

function materialBalance(chess, color) {
  let s = 0;
  for (const row of chess.board()) for (const p of row) if (p) s += (p.color === color ? 1 : -1) * VAL[p.type];
  return s;
}

/**
 * What does an engine line achieve for `side` (the side to move in `fen`)?
 * Returns { kind: 'mate'|'material'|'promotion'|'quiet', gain, mateIn, motif, detail, first, captured }
 */
export function readLine(fen, pv, { mate = null, maxPlies = 10 } = {}) {
  const chess = new Chess(fen);
  const side = chess.turn();
  const startBal = materialBalance(chess, side);
  const res = { side, kind: 'quiet', gain: 0, mateIn: null, motif: null, detail: null, first: null, line: [] };
  if (!pv || !pv.length) return res;

  let bal = startBal;
  let bestBal = startBal;
  let promoted = false;
  const steps = [];
  for (let i = 0; i < Math.min(pv.length, maxPlies); i++) {
    const before = new Chess(chess.fen());
    const m = uciMove(chess, pv[i]);
    if (!m) break;
    steps.push({ m, before, after: new Chess(chess.fen()) });
    res.line.push(m.san);
    if (m.promotion && m.color === side) promoted = true;
    bal = materialBalance(chess, side);
    // Count material only at quiet points so a capture-recapture isn't read as a gain.
    const next = pv[i + 1];
    const nextIsCapture = next && chess.get(next.slice(2, 4));
    if (!nextIsCapture && i % 2 === 1) bestBal = Math.max(bestBal, bal);
    if (chess.isCheckmate()) { res.matePattern = matePattern(chess, m); break; }
  }
  if (steps.length && steps.length % 2 === 1) {
    // line ended on our move: only count it if the opponent can't simply take back
    const last = steps[steps.length - 1];
    if (!last.after.isCheckmate()) {
      const recap = last.m.captured && last.after.attackers(last.m.to, opp(side)).length;
      if (!recap) bestBal = Math.max(bestBal, bal);
    }
  }
  res.first = steps[0]?.m || null;
  res.gain = bestBal - startBal;

  if (mate != null && mate > 0) { res.kind = 'mate'; res.mateIn = mate; }
  else if (res.matePattern) { res.kind = 'mate'; res.mateIn = Math.ceil(steps.length / 2); }
  else if (res.gain >= 2) res.kind = 'material';
  else if (promoted) res.kind = 'promotion';

  // Which pattern made it work? Look at our first three moves of the line.
  if (res.kind === 'mate' && res.matePattern && res.matePattern !== 'mate') {
    res.motif = res.matePattern;
  }
  for (let k = 0; k < steps.length && k <= 4 && !res.motif && res.kind !== 'quiet'; k += 2) {
    const { m, before, after } = steps[k];
    if (k === 0 && m.captured) {
      const victimDefended = before.attackers(m.to, opp(side)).length > 0;
      if (!victimDefended || VAL[m.captured] > VAL[m.piece]) {
        if (VAL[m.captured] >= 2 || res.gain >= 2) {
          res.motif = 'hanging';
          res.detail = { sq: m.to, type: m.captured, by: m.piece, defended: victimDefended };
          break;
        }
      }
    }
    const disc = detectDiscovered(before, after, m);
    if (disc) { res.motif = 'discovered'; res.detail = disc; break; }
    const fork = detectFork(after, m.to);
    if (fork) { res.motif = 'fork'; res.detail = fork; break; }
    const line = detectLine(after, m.to);
    if (line) { res.motif = line.motif; res.detail = line; break; }
  }
  if (!res.motif && res.kind === 'mate') res.motif = 'mate';
  if (!res.motif && res.kind === 'promotion') res.motif = 'promotion';
  if (!res.motif && res.kind === 'material') res.motif = 'combination';
  return res;
}

// Was this threat already there before our move? (Null-move test: let the opponent move twice.)
export function threatExisted(fenBefore, threatUci) {
  const c = new Chess(fenBefore);
  if (c.inCheck()) return false;
  const parts = fenBefore.split(' ');
  parts[1] = parts[1] === 'w' ? 'b' : 'w';
  parts[3] = '-';
  try {
    const n = new Chess(parts.join(' '));
    const m = uciMove(n, threatUci);
    if (!m) return false;
    // A threat means the move already won something (a capture) or mated.
    return n.isCheckmate() || (!!m.captured && (VAL[m.captured] >= 3 || !n.attackers(m.to, n.turn()).length));
  } catch { return false; }
}

// Did the move just played stop defending the square it used to guard?
export function wasDefender(fenBefore, move, sq) {
  const c = new Chess(fenBefore);
  const map = boardMap(c);
  return attacksFrom(map, move.from).includes(sq) && c.attackers(sq, move.color).length === 1;
}

export function pieceAt(fen, sq) {
  const p = new Chess(fen).get(sq);
  return p ? p.type : null;
}

// Pawn moves in front of one's own castled king.
export function weakensKing(fenBefore, move) {
  if (move.piece !== 'p') return false;
  const c = new Chess(fenBefore);
  const k = kingSq(c, move.color);
  if (!k) return false;
  const kf = k.charCodeAt(0) - 97;
  const homeRank = move.color === 'w' ? '1' : '8';
  if (k[1] !== homeRank || (kf > 2 && kf < 6)) return false;
  const pf = move.from.charCodeAt(0) - 97;
  return Math.abs(pf - kf) <= 1;
}
