// The coach: turns engine output into plain-language feedback, tags each of your
// mistakes with a weakness, and teaches a thinking habit for it.
import { readLine, threatExisted, wasDefender, weakensKing, uciToSan, PIECE_NAME, uciMove } from './motifs.js';
import { buildGame, VAL } from './analysis.js';
import { Chess } from './chess.js';

// Weakness vocabulary. `habit` is the thinking rule the coach teaches for it.
export const TAGS = {
  hanging_piece: {
    label: 'Leaving pieces en prise', group: 'Board vision', theme: 'hanging',
    habit: 'Blunder check before you let go: look at the square your piece lands on and every piece you leave behind. Who attacks it? Who defends it?',
    question: 'After my move, can any of my pieces simply be taken?',
  },
  removed_defender: {
    label: 'Moving a defender away', group: 'Board vision', theme: 'hanging',
    habit: 'Before moving a piece, ask what it was guarding. If it was the only defender of something, that job goes with it.',
    question: 'What is this piece defending right now?',
  },
  ignored_threat: {
    label: "Missing your opponent's threats", group: 'Board vision', theme: 'defend',
    habit: "After every opponent move, stop and ask: what does that move attack, and what does it want to do next? Answer that before you look for your own ideas.",
    question: 'What is my opponent threatening?',
  },
  allowed_fork: {
    label: 'Walking into forks', group: 'Tactics against you', theme: 'fork',
    habit: 'Watch for squares where an enemy knight or queen can hit two of your pieces at once — especially king + queen or king + rook. Keep valuable pieces off the same fork pattern.',
    question: 'Can any enemy piece attack two of my pieces at once?',
  },
  allowed_pin: {
    label: 'Getting pinned or skewered', group: 'Tactics against you', theme: 'pin',
    habit: 'Pieces lined up on the same line as your king or queen are a target. When your king, queen and another piece share a file, rank or diagonal, check for enemy bishops, rooks and queens.',
    question: 'Are my valuable pieces lined up on one line?',
  },
  allowed_discovered: {
    label: 'Missing discovered attacks', group: 'Tactics against you', theme: 'discovered',
    habit: 'Look behind the enemy pieces: when one of them moves away, which line opens? A piece standing between an enemy rook/bishop/queen and your king or queen is a loaded gun.',
    question: 'If that enemy piece moved, what would the piece behind it hit?',
  },
  allowed_tactic: {
    label: "Missing your opponent's tactics", group: 'Tactics against you', theme: 'defend',
    habit: "Keep the threat score from their side too. After your move, can one reply give them two threats while you have none? If so, pick a move that stops one and makes one of your own.",
    question: 'After my move, what is the threat score for them?',
  },
  allowed_mate: {
    label: 'Allowing checkmate', group: 'King safety', theme: 'mate',
    habit: 'Treat mate on your king as a list of conditions. Which squares does their queen need, and which of your pieces is the only one stopping it? Do not move that piece or let it be pinned.',
    question: 'What is the one thing stopping mate on my king?',
  },
  back_rank: {
    label: 'Back-rank weakness', group: 'King safety', theme: 'back_rank',
    habit: 'When your king sits behind three unmoved pawns, it has no escape square. In a quiet moment, make "luft" (a little pawn move like h3/h6) or keep a rook on the back rank.',
    question: 'If a rook checks my king on the back rank, can it escape?',
  },
  king_safety: {
    label: 'Weakening your king', group: 'King safety', theme: 'mate',
    habit: 'Pawns in front of your castled king are its shield. Push them only with a clear reason, never "just because".',
    question: 'Does this pawn move open a path to my king?',
  },
  missed_mate: {
    label: 'Missing checkmates', group: 'Finding wins', theme: 'mate',
    habit: 'Do not start with moves. Start with the king: which squares does it still have, and which squares must your pieces control to take them away? Then ask what stops that, and remove it.',
    question: 'This is almost mate. What exactly stops it?',
  },
  missed_material: {
    label: 'Missing free material', group: 'Finding wins', theme: 'hanging',
    habit: "After each of their moves, name the targets: which pieces have no defender, or only one? A target with one defender is a condition you can change by chasing, taking or pinning that defender.",
    question: 'Which of their pieces is loose, or held by one defender?',
  },
  missed_fork: {
    label: 'Missing forks', group: 'Finding wins', theme: 'fork',
    habit: 'A fork takes the threat score to 2-0 in one move. Name two targets first, then find the square from which one piece hits both.',
    question: 'Can I attack two things with one move?',
  },
  missed_pin: {
    label: 'Missing pins and skewers', group: 'Finding wins', theme: 'pin',
    habit: 'Whenever enemy pieces line up (king, queen, rook) on a file, rank or diagonal, look for a bishop, rook or queen move onto that line.',
    question: 'Are any enemy pieces lined up?',
  },
  missed_discovered: {
    label: 'Missing discovered attacks', group: 'Finding wins', theme: 'discovered',
    habit: "Notice when one of your pieces stands in front of your own rook, bishop or queen aimed at something valuable. Moving it with a threat creates two attacks at once.",
    question: 'Which of my pieces is blocking my own attack?',
  },
  missed_tactic: {
    label: 'Missing combinations', group: 'Finding wins', theme: 'tactic',
    habit: 'When two threats almost work, list what stops each one. If the same piece or square is on both lists, change that one thing. The winning move is often quiet.',
    question: 'What single thing stops both of my threats?',
  },
  promotion: {
    label: 'Passed pawns', group: 'Endgames', theme: 'promotion',
    habit: 'Passed pawns must be pushed (yours) or blockaded (theirs). Count how many moves each pawn needs to promote and whether a king or piece can catch it.',
    question: 'Can a passed pawn run to promotion?',
  },
  endgame_technique: {
    label: 'Endgame technique', group: 'Endgames', theme: 'endgame',
    habit: 'In the endgame the king is a fighting piece: bring it to the centre, create a passed pawn, and trade pieces (not pawns) when you are ahead.',
    question: 'Is my king active? Where is the passed pawn?',
  },
  opening_principles: {
    label: 'Opening principles', group: 'Strategy', theme: 'opening',
    habit: 'In the opening: control the centre, develop knights and bishops, castle early, and avoid moving the same piece twice or bringing the queen out too soon.',
    question: 'Does this move develop a piece or fight for the centre?',
  },
  positional: {
    label: 'Positional judgement', group: 'Strategy', theme: 'positional',
    habit: 'When there is no tactic, improve your worst piece, and ask what your opponent wants to do next — then stop it.',
    question: 'What is my worst piece? What is my opponent planning?',
  },
  time_trouble: {
    label: 'Errors in time trouble', group: 'Habits', theme: null,
    habit: 'With little time left, just count the threat score: what do they threaten, what do I threaten, and does my move answer theirs? Use your time earlier in critical positions, not in the opening.',
    question: 'Am I spending my time where the game is decided?',
  },
};

export const ERROR_CLASSES = ['inaccuracy', 'mistake', 'blunder', 'miss'];
const GOOD_CLASSES = ['brilliant', 'great', 'best', 'excellent'];
const pname = (t) => PIECE_NAME[t] || t;

function lineMate(p) {
  return p?.eval?.mate != null && p.eval.mate > 0 ? p.eval.mate : null;
}

// Analyse one of your moves: what went wrong (or right), and why.
export function diagnose(fens, moves, pos, cls, i, clockMs, baseMs, phase) {
  const m = moves[i];
  const before = pos[i], after = pos[i + 1];
  const c = cls[i];
  const tags = [];
  const out = { ply: i, cls: c, tags, missed: null, allowed: null, cause: null };

  // What could you have done? (your best line from the position before the move)
  if (before.pv?.length) {
    const missed = readLine(fens[i], before.pv, { mate: lineMate(before) });
    out.missed = missed;
  }
  // What can the opponent do now? (their best line after your move)
  if (after.pv?.length && !after.terminal) {
    const allowed = readLine(fens[i + 1], after.pv, { mate: lineMate(after) });
    out.allowed = allowed;
  }

  if (!ERROR_CLASSES.includes(c)) return out;

  const missed = out.missed, allowed = out.allowed;
  const playedUci = m.from + m.to + (m.promotion || '');
  const missedReal = missed && (missed.kind === 'mate' || missed.kind === 'material' || missed.kind === 'promotion') && missed.first && (missed.first.from + missed.first.to) !== (m.from + m.to);
  const allowedReal = allowed && (allowed.kind === 'mate' || allowed.kind === 'material' || allowed.kind === 'promotion');

  if (allowedReal) {
    const f = allowed.first;
    const preExisting = f && threatExisted(fens[i], f.from + f.to + (f.promotion || ''));
    if (allowed.kind === 'mate') {
      tags.push(allowed.motif === 'back_rank' ? 'back_rank' : 'allowed_mate');
      if (preExisting) tags.push('ignored_threat');
    } else if (allowed.motif === 'hanging') {
      const sq = allowed.detail.sq;
      if (sq === m.to) { tags.push('hanging_piece'); out.cause = 'moved_into_attack'; }
      else if (wasDefender(fens[i], m, sq)) { tags.push('removed_defender'); out.cause = 'removed_defender'; }
      else if (preExisting) { tags.push('ignored_threat'); out.cause = 'ignored'; }
      else { tags.push('hanging_piece'); out.cause = 'left_hanging'; }
    } else if (allowed.motif === 'fork') tags.push('allowed_fork');
    else if (allowed.motif === 'pin' || allowed.motif === 'skewer') tags.push('allowed_pin');
    else if (allowed.motif === 'discovered') tags.push('allowed_discovered');
    else if (allowed.motif === 'promotion') tags.push('promotion');
    else if (preExisting) tags.push('ignored_threat');
    else tags.push('allowed_tactic');
  }
  if (missedReal && (!allowedReal || c === 'miss' || missed.kind === 'mate')) {
    if (missed.kind === 'mate') tags.push('missed_mate');
    else if (missed.motif === 'hanging') tags.push('missed_material');
    else if (missed.motif === 'fork') tags.push('missed_fork');
    else if (missed.motif === 'pin' || missed.motif === 'skewer') tags.push('missed_pin');
    else if (missed.motif === 'discovered') tags.push('missed_discovered');
    else if (missed.motif === 'promotion') tags.push('promotion');
    else tags.push('missed_tactic');
  }
  if (!tags.length) {
    if (weakensKing(fens[i], m)) tags.push('king_safety');
    else if (phase === 'endgame') tags.push('endgame_technique');
    else if (phase === 'opening') tags.push('opening_principles');
    else tags.push('positional');
  }
  if (clockMs != null && baseMs && (clockMs < 30000 || clockMs < baseMs * 0.1)) tags.push('time_trouble');
  out.tags = [...new Set(tags)];
  return out;
}

// Build the "key moments" for the player's side of an analysed game.
export function extractMoments(game, analysis) {
  const { fens, moves } = buildGame(game.sans, game.startFen);
  const { pos, cls, loss } = analysis;
  const out = [];
  const me = game.userColor;
  for (let i = 0; i < moves.length; i++) {
    const m = moves[i];
    if (me && m.color !== me) continue;
    if (cls[i] === 'book') continue;
    const before = pos[i];
    const phase = analysis.phases?.[i] || 'middlegame';
    const clockMs = game.clocks?.[i] ?? null;
    let d = null;
    const isError = ERROR_CLASSES.includes(cls[i]) && (cls[i] !== 'inaccuracy' || loss[i] >= 7);
    // A "chance": you had a clear tactic (mate or winning material, and only one good move).
    let chance = null;
    const uniq = before.wp2Stm == null || before.wpStm - before.wp2Stm >= 12;
    if (before.pv?.length && uniq && !before.terminal) {
      const r = readLine(fens[i], before.pv, { mate: lineMate(before) });
      if ((r.kind === 'mate' && r.mateIn <= 4) || (r.kind === 'material' && r.gain >= 2)) chance = r;
    }
    if (!isError && !chance) continue;
    d = diagnose(fens, moves, pos, cls, i, clockMs, game.baseMs, phase);
    const found = loss[i] <= 2;
    out.push({
      id: `${game.id}:${i}`,
      gameId: game.id, ply: i, date: game.date || Date.now(), color: m.color,
      fen: fens[i], fenAfter: fens[i + 1],
      played: m.from + m.to + (m.promotion || ''), playedSan: m.san,
      best: before.best, bestSan: before.best ? uciToSan(fens[i], before.best) : null,
      pv: before.pv || [], refutation: pos[i + 1]?.pv || [],
      cls: cls[i], loss: loss[i], phase, clockMs,
      kind: isError ? 'error' : 'chance', found,
      chanceMotif: chance ? (chance.kind === 'mate' ? (chance.motif === 'back_rank' ? 'back_rank' : 'mate') : chance.motif) : null,
      chanceGain: chance ? (chance.kind === 'mate' ? 99 : chance.gain) : 0,
      tags: isError ? d.tags : [],
      wpBefore: before.wpStm,
    });
  }
  return out;
}

// ---------- plain-language explanation for the review screen ----------
export function describeMotif(r, who) {
  if (!r || !r.motif) return '';
  const d = r.detail;
  switch (r.motif) {
    case 'hanging': return `${who} can take the ${d.defended ? 'under-defended' : 'undefended'} ${pname(d.type)} on ${d.sq} with ${r.first.san}`;
    case 'fork': return `${r.first.san} — the ${pname(d.piece)} on ${d.sq} forks ${d.targets.map((t) => `the ${pname(t.type)} on ${t.sq}`).join(' and ')}`;
    case 'pin': return `${who === 'You' ? 'your' : 'their'} ${pname(d.piece)} pins the ${pname(d.front.type)} on ${d.front.sq} to the ${pname(d.back.type)} on ${d.back.sq}`;
    case 'skewer': return `a skewer: the ${pname(d.front.type)} on ${d.front.sq} must move and the ${pname(d.back.type)} on ${d.back.sq} behind it falls`;
    case 'discovered': return `a discovered ${d.check ? 'check' : 'attack'}: moving the ${pname(d.mover)} uncovers the ${pname(d.piece)} on ${d.sq} against the ${pname(d.target.type)} on ${d.target.sq}`;
    case 'back_rank': return 'a back-rank mate — the king is trapped behind its own pawns';
    case 'smothered': return 'a smothered mate with the knight';
    case 'mate': return `a forced mate in ${r.mateIn}`;
    case 'promotion': return 'a pawn runs through to promote';
    case 'combination': return `a combination winning about ${r.gain} point${r.gain === 1 ? '' : 's'} of material`;
    default: return '';
  }
}

const lineText = (r, n = 6) => (r?.line?.length ? r.line.slice(0, n).join(' ') : '');

export function explain({ fens, moves, pos, cls, idx, userColor, clockMs, baseMs, phase }) {
  const i = idx - 1;
  const m = moves[i];
  const c = cls[i];
  const mine = !userColor || m.color === userColor;
  const youWord = mine ? 'You' : (m.color === 'w' ? 'White' : 'Black');
  const theyWord = mine ? 'your opponent' : 'the other side';
  const d = diagnose(fens, moves, pos, cls, i, clockMs, baseMs, phase);
  const res = { points: [], habits: [], questions: [], tags: d.tags };

  if (GOOD_CLASSES.includes(c) || c === 'good') {
    const r = d.missed; // the engine line from before the move (which you followed)
    if (c === 'brilliant') res.points.push({ k: 'good', t: `A real sacrifice: ${m.san} gives up material, but the follow-up works for ${youWord === 'You' ? 'you' : youWord}.` });
    if (c === 'great') res.points.push({ k: 'good', t: `The only move that keeps the advantage — every alternative was clearly worse.` });
    if (r && r.kind !== 'quiet' && r.motif) res.points.push({ k: 'good', t: `Idea: ${describeMotif(r, youWord)}.` });
    else if (c === 'best') res.points.push({ k: 'good', t: `${m.san} was the engine's top choice.` });
    return res;
  }
  if (c === 'book') { res.points.push({ k: 'info', t: 'A known opening move.' }); return res; }

  const bestSan = pos[i].best ? uciToSan(fens[i], pos[i].best) : null;
  const allowed = d.allowed, missed = d.missed;
  const allowedReal = allowed && allowed.kind !== 'quiet';
  const missedReal = missed && missed.kind !== 'quiet';

  if (allowedReal) {
    let t;
    if (allowed.kind === 'mate') t = `After ${m.san}, ${theyWord} has ${describeMotif(allowed, 'they')}: ${lineText(allowed, 8)}.`;
    else if (d.cause === 'moved_into_attack') t = `${m.san} puts the ${pname(m.piece)} on a square where it can be taken: ${lineText(allowed)}.`;
    else if (d.cause === 'removed_defender') t = `${m.san} moved away the only defender of the ${pname(allowed.detail.type)} on ${allowed.detail.sq}. Now ${lineText(allowed)}.`;
    else if (d.cause === 'ignored') t = `The ${pname(allowed.detail.type)} on ${allowed.detail.sq} was already under attack, and ${m.san} didn't deal with it: ${lineText(allowed)}${allowed.gain > (VAL[allowed.detail.type] || 0) ? ` — it costs about ${allowed.gain} points in total` : ''}.`;
    else t = `Now ${theyWord} has ${describeMotif(allowed, 'They') || 'a strong reply'}: ${lineText(allowed)}${allowed.gain >= 2 ? ` (wins about ${allowed.gain} points)` : ''}.`;
    res.points.push({ k: 'bad', t });
  }
  if (missedReal && bestSan) {
    const t = missed.kind === 'mate'
      ? `${bestSan} would have won: ${describeMotif(missed, youWord)} — ${lineText(missed, 8)}.`
      : `Instead, ${bestSan} was strong: ${describeMotif(missed, youWord) || 'it keeps the advantage'} — ${lineText(missed)}.`;
    res.points.push({ k: 'better', t });
  } else if (bestSan) {
    res.points.push({ k: 'better', t: `Better was ${bestSan}${missed?.line?.length ? ` (${lineText(missed, 5)})` : ''}.` });
  }
  if (c === 'miss') res.points.unshift({ k: 'bad', t: `${theyWord[0].toUpperCase() + theyWord.slice(1)}'s previous move was a mistake, and this move let the chance slip.` });
  if (!allowedReal && !missedReal) {
    res.points.push({ k: 'info', t: `No immediate tactic — this is about position. The evaluation dropped from ${fmtWp(pos[i].wpStm)} to ${fmtWp(100 - pos[i + 1].wpStm)} winning chances.` });
  }
  for (const tg of d.tags) {
    if (!TAGS[tg]) continue;
    res.habits.push({ tag: tg, label: TAGS[tg].label, t: TAGS[tg].habit });
    res.questions.push(TAGS[tg].question);
  }
  if (clockMs != null && d.tags.includes('time_trouble')) res.points.push({ k: 'info', t: `You had ${fmtClock(clockMs)} left on the clock.` });
  return res;
}

export const fmtWp = (wp) => `${Math.round(wp)}%`;
export function fmtClock(ms) {
  const s = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

// A fixed thinking routine the coach shows; the step that failed is highlighted.
export const THINKING_STEPS = [
  { key: 'targets', title: 'Name the targets', text: 'Before any moves: their king, loose pieces, and the squares your pieces need.', tags: ['missed_material', 'missed_pin', 'positional', 'opening_principles', 'endgame_technique', 'promotion'] },
  { key: 'score', title: 'Count the threats', text: 'Yours against theirs, like a score. You want 2-0.', tags: ['ignored_threat', 'missed_fork', 'missed_discovered', 'time_trouble'] },
  { key: 'missing', title: "Ask what's stopping it", text: 'List what blocks each threat. If one thing blocks two, change that.', tags: ['missed_mate', 'missed_tactic'] },
  { key: 'reverse', title: 'Score it for them', text: 'After your move, can they get to 2-0, or back to 1-1?', tags: ['allowed_tactic', 'allowed_fork', 'allowed_pin', 'allowed_discovered', 'allowed_mate', 'back_rank', 'hanging_piece', 'removed_defender', 'king_safety'] },
];

export { uciMove, Chess, VAL };
