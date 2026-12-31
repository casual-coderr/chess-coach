// Plain words for why a puzzle's move works and why the one you tried does not. Built from two short
// engine lines; material is counted on the board at the end of each line, never guessed.
import { Chess } from './chess.js';
import { VAL } from './analysis.js';
import { uciMove, readLine, PIECE_NAME } from './motifs.js';
import { describeMotif } from './coach.js';
import { threats, threatsText } from './ledger.js';

const NUM = ['no', 'a', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight'];
const some = (n, t) => `${n === 1 ? 'a' : NUM[n]} ${PIECE_NAME[t]}${n > 1 ? 's' : ''}`;
const listed = (xs) => (xs.length > 1 ? `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}` : xs[0]);

// "a bishop up", "two pawns down", "with a bishop against two pawns", "with equal material"
export function materialWords(fen, me) {
  const d = { q: 0, r: 0, b: 0, n: 0, p: 0 };
  for (const row of new Chess(fen).board()) for (const x of row) if (x && x.type !== 'k') d[x.type] += x.color === me ? 1 : -1;
  const up = Object.keys(d).filter((t) => d[t] > 0).map((t) => some(d[t], t));
  const down = Object.keys(d).filter((t) => d[t] < 0).map((t) => some(-d[t], t));
  if (up.length && down.length) return `with ${listed(up)} against ${listed(down)}`;
  return up.length ? `${listed(up)} up` : down.length ? `${listed(down)} down` : 'with equal material';
}

// Play the move and the engine's continuation, stopping at the last point where no capture is pending.
function playOut(fen, uci, pv, maxPlies = 8) {
  const c = new Chess(fen);
  const steps = [];
  for (const u of [uci, ...pv].slice(0, maxPlies + 1)) {
    const m = uciMove(c, u);
    if (!m) break;
    steps.push({ m, fen: c.fen(), mate: c.isCheckmate() });
  }
  let end = 0;
  steps.forEach((s, i) => {
    const next = steps[i + 1];
    if (s.mate || (i < maxPlies && !next?.m.captured && (next || !s.m.captured))) end = i;
  });
  return { steps, end, shown: steps.slice(0, end + 1) };
}

// A capture the other side would like to make in this line, but which allows mate at once.
function poisoned(steps, me) {
  let best = null;
  for (const s of steps.slice(0, 6)) {
    const c = new Chess(s.fen);
    if (c.turn() === me || s.mate) continue;
    for (const m of c.moves({ verbose: true })) {
      if (!m.captured || VAL[m.captured] < 3 || (best && VAL[m.captured] <= best.v)) continue;
      c.move({ from: m.from, to: m.to, promotion: m.promotion });
      const mate = c.moves({ verbose: true }).find((x) => x.san.endsWith('#'));
      c.undo();
      if (mate) best = { v: VAL[m.captured], san: m.san, mate: mate.san.replace('#', '') };
    }
  }
  return best;
}

// `reply`: the engine's line for the opponent after the move, { pv, mate } from the opponent's side.
export function whyWorks(fen, uci, reply) {
  const c = new Chess(fen), me = c.turn(), wasCheck = c.inCheck();
  const m = uciMove(c, uci);
  if (!m) return null;
  const title = `Why ${m.san} works`;
  if (c.isCheckmate()) return { title, text: `${m.san} is checkmate.`, line: '' };
  const { steps, end, shown } = playOut(fen, uci, reply?.pv || []);
  const out = [];
  const mine = threats(c.fen(), me).out.filter((t) => t.kind !== 'check');
  const lead = wasCheck ? (m.piece === 'k' && !m.captured ? `${m.san} steps out of check` : `${m.san} answers the check`) : c.inCheck() ? `${m.san} gives check` : '';
  const idea = readLine(fen, [uci, ...(reply?.pv || [])]);
  if (mine.length) out.push(`${lead ? `${lead} and` : m.san} leaves you threatening ${threatsText(mine).replace(/#/g, '')}.`);
  else if (lead) out.push(`${lead}.`);
  if (!mine.length && idea.kind !== 'quiet' && idea.kind !== 'mate' && idea.motif !== 'combination') out.push(`The idea: ${describeMotif(idea, 'You').replace(/^You /, 'you ')}.`);
  if (reply?.mate != null && reply.mate < 0) out.push(`It forces mate in ${-reply.mate + 1}.`.replace('mate in 1.', 'mate.'));
  else if (steps[end]) {
    const trap = poisoned(steps, me);
    if (trap) out.push(`If they try ${trap.san}, you have ${trap.mate} mate.`);
    out.push(`You finish ${materialWords(steps[end].fen, me)}.`);
  }
  return { title, text: out.join(' '), line: shown.length > 1 ? shown.map((s) => s.m.san).join(' ') : '' };
}

// `better`: the right move's reply line, used to judge how much was given away.
export function whyNot(fen, uci, reply, { goodSan = '', stillWinning = false } = {}) {
  const c = new Chess(fen), me = c.turn();
  const m = uciMove(c, uci);
  if (!m) return null;
  const title = `Why ${m.san} does not`;
  if (c.isGameOver()) return { title, text: 'It ends the game in a draw.', line: '' };
  const { steps, end, shown } = playOut(fen, uci, reply?.pv || []);
  const r = steps[1]?.m;
  if (!r) return null;
  const line = shown.length > 1 ? shown.map((s) => s.m.san).join(' ') : '';
  if (reply.mate != null && reply.mate > 0) {
    const n = reply.mate;
    return { title, text: n === 1 ? `It allows ${r.san.replace('#', '')} mate.` : `It allows mate in ${n}, starting with ${r.san}.`, line };
  }
  const out = [];
  const check = /\+$/.test(r.san);
  const pending = threats(c.fen(), me).out.filter((t) => t.kind !== 'check');
  const theirs = readLine(c.fen(), reply.pv);
  if (check) out.push(`They reply ${r.san}${r.captured ? `, taking your ${PIECE_NAME[r.captured]} with check` : ', which is check'}.${pending.length ? ' You must answer it, so there is no time for your own threats.' : ''}`);
  else if (theirs.kind === 'material' && theirs.motif && theirs.motif !== 'combination') out.push(`Now ${describeMotif(theirs, 'they')}.`);
  else out.push(`They reply ${r.san}${r.captured ? `, taking your ${PIECE_NAME[r.captured]}` : ''}.`);
  const later = steps.slice(2, end + 1).find((s) => s.m.color !== me && s.m.captured && VAL[s.m.captured] >= 3);
  if (later) out.push(`Later ${later.m.san} takes your ${PIECE_NAME[later.m.captured]}.`);
  out.push(`You finish ${materialWords(steps[end].fen, me)}.`);
  if (stillWinning) out.push(`You are still better, but ${goodSan} is stronger.`);
  return { title, text: out.join(' '), line };
}
