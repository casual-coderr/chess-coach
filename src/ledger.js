// The thinking technique behind the coach: find the targets first, keep a score of threats
// (yours against theirs, aiming for 2-0), then ask what stops the threats that almost work.
// Board logic only, no engine: it reads threats one move deep.
import { Chess } from './chess.js';
import { VAL, exchangeLoss } from './analysis.js';
import { boardMap, attacksFrom, detectLine, PIECE_NAME } from './motifs.js';

const other = (c) => (c === 'w' ? 'b' : 'w');
const name = (x) => `${PIECE_NAME[x.type]} on ${x.sq}`;
const list = (xs) => (xs.length > 1 ? `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}` : xs[0] || '');
const undo = (m) => ({ from: m.from, to: m.to, promotion: m.promotion });

// The same position with `color` to move.
function asMover(fen, color) {
  const f = fen.split(' ');
  if (f[1] === color) return { fen, inCheck: false };
  const inCheck = new Chess(fen).inCheck();
  f[1] = color; f[3] = '-';
  return { fen: f.join(' '), inCheck };
}
const mateReply = (c) => c.moves({ verbose: true }).find((m) => m.san.endsWith('#')) || null;

// What `color` threatens: a mate in one, a piece that can be won, a pawn that can queen, a check
// that must be answered. `spoiled` holds captures that win a piece but walk into mate.
export function threats(fen, color) {
  const out = [], spoiled = [];
  let pos;
  try { pos = asMover(fen, color); } catch { return { out, spoiled }; }
  if (pos.inCheck) out.push({ kind: 'check' });
  let c, moves;
  try { c = new Chess(pos.fen); moves = c.moves({ verbose: true }); } catch { return { out, spoiled }; }
  if (!pos.inCheck) {
    const mate = moves.find((m) => m.san.endsWith('#'));
    if (mate) out.push({ kind: 'mate', from: mate.from, to: mate.to, san: mate.san });
  }
  const targets = new Map();
  for (const m of moves) {
    if (!m.captured || m.captured === 'p' || m.captured === 'k') continue;
    if (!targets.has(m.to)) targets.set(m.to, []);
    targets.get(m.to).push(m);
  }
  for (const [sq, caps] of targets) {
    if (out.some((t) => t.kind === 'mate' && t.to === sq)) continue; // the same move, already counted as mate
    if (exchangeLoss(pos.fen, sq) < 1) continue;
    const type = caps[0].captured;
    let bad = null, good = null;
    for (const m of caps.sort((a, b) => VAL[a.piece] - VAL[b.piece])) {
      c.move(undo(m));
      const reply = mateReply(c);
      c.undo();
      if (!reply) { good = m; break; }
      bad ||= { sq, type, from: m.from, mate: reply };
    }
    if (good) out.push({ kind: 'win', sq, type, from: good.from, to: sq });
    else spoiled.push(bad);
  }
  const queening = moves.find((m) => {
    if (m.promotion !== 'q' || m.captured) return false;
    c.move(undo(m));
    const safe = exchangeLoss(c.fen(), m.to) === 0;
    c.undo();
    return safe;
  });
  if (queening) out.push({ kind: 'promote', from: queening.from, to: queening.to });
  return { out, spoiled };
}

export function ledger(fen, me) {
  return { mine: threats(fen, me).out, theirs: threats(fen, other(me)).out };
}

// `hide` keeps a puzzle's answer out of the text.
export function threatText(t, { hide = false } = {}) {
  if (t.kind === 'mate') return hide ? 'a mate in one' : `mate with ${t.san.replace('#', '')}`;
  if (t.kind === 'win') return `the ${name({ type: t.type, sq: t.sq })}`;
  if (t.kind === 'promote') return `the pawn on ${t.from} queening`;
  return 'check';
}
export const threatsText = (ts, opts) => list(ts.map((t) => threatText(t, opts))) || 'nothing';

// What the score asks of the side to move.
export function scoreAdvice({ mine, theirs }) {
  const a = mine.length, b = theirs.length;
  if (!b) return a >= 2 ? 'They cannot meet two threats at once. Pick the one that wins most.' : a ? 'Nothing to answer. Carry out your threat, or add a second one first.' : 'Nothing to answer. Look for one move that makes two threats.';
  if (b >= 2) return 'You cannot save both one at a time. Cover both with one move, or save one with a threat of your own.';
  return a ? 'Look for a move that answers their threat and adds a second of yours.' : 'Answer it with a move that also threatens something.';
}

// Targets for `me`: the enemy king and how boxed in it is, and enemy pieces nothing defends.
export function targets(fen, me) {
  const c = new Chess(fen), map = boardMap(c), foe = other(me);
  const king = Object.keys(map).find((s) => map[s].type === 'k' && map[s].color === foe);
  const exits = attacksFrom(map, king).filter((s) => map[s]?.color !== foe && !c.attackers(s, me).length);
  const loose = Object.keys(map)
    .filter((s) => map[s].color === foe && !['k', 'p'].includes(map[s].type) && !c.attackers(s, foe).length)
    .map((sq) => ({ sq, type: map[sq].type }));
  return { king, exits, loose };
}

// Threats of the side to move that almost work, each with the squares of the pieces that stop it,
// and `shared`: the piece standing in the way of more than one of them.
export function blockers(fen) {
  const c = new Chess(fen), me = c.turn(), foe = other(me), map = boardMap(c);
  const items = [], seen = new Set();
  const add = (key, text, squares) => { if (!seen.has(key)) { seen.add(key); items.push({ text, squares }); } };

  for (const m of c.moves({ verbose: true })) {
    if (!/\+$/.test(m.san)) continue;
    c.move(undo(m));
    const replies = c.moves({ verbose: true });
    c.undo();
    const from = [...new Set(replies.map((r) => r.from))];
    if (from.length !== 1) continue;
    const r = replies[0];
    if (r.piece !== 'k') add(`m${r.from}`, `One of your checks is mate if the ${name({ type: r.piece, sq: r.from })} is gone.`, [r.from]);
    else if (replies.length === 1 && !r.captured) add(`k${r.to}`, `One of your checks is mate if the king cannot reach ${r.to}.`, [r.to]);
  }
  for (const s of threats(fen, me).spoiled) {
    add(`s${s.sq}`, `Taking the ${name(s)} allows ${s.mate.san}. Your own king needs an answer to that first.`, [s.mate.from]);
  }
  const reach = new Set(c.moves({ verbose: true }).filter((m) => m.captured && !['p', 'k'].includes(m.captured)).map((m) => m.to));
  for (const sq of reach) {
    const guards = c.attackers(sq, foe);
    if (guards.length !== 1 || exchangeLoss(fen, sq) >= 1) continue;
    add(`g${sq}`, `The ${name({ ...map[sq], sq })} is defended only by the ${name({ ...map[guards[0]], sq: guards[0] })}.`, [guards[0]]);
  }
  for (const sq of Object.keys(map)) {
    if (map[sq].color !== foe) continue;
    const l = detectLine(c, sq);
    if (l?.motif === 'pin' && l.absolute && l.front.type !== 'p') add(`p${l.front.sq}`, `Your ${name(l.front)} is pinned by the ${name({ type: l.piece, sq })}.`, [sq]);
  }
  const count = new Map();
  for (const it of items) for (const s of new Set(it.squares)) count.set(s, (count.get(s) || 0) + 1);
  const top = [...count].sort((a, b) => b[1] - a[1])[0];
  const shared = top && top[1] > 1 ? { sq: top[0], type: map[top[0]]?.type || null, n: top[1] } : null;
  items.sort((a, b) => (shared ? b.squares.includes(shared.sq) - a.squares.includes(shared.sq) : 0));
  return { items: items.slice(0, 3), shared };
}
export { name as pieceName, list as listWords };
