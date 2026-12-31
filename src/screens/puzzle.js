// Puzzle player: a set of puzzles one after another, then a summary of the set.
import { Chess } from '../chess.js';
import { BoardView } from '../board.js';
import { db, settings } from '../db.js';
import { checkMove, recordResult, warmUp, THEMES } from '../puzzles.js';
import { TAGS } from '../coach.js';
import { uciMove, PIECE_NAME } from '../motifs.js';
import { targets, ledger, threatsText, scoreAdvice, blockers, pieceName, listWords } from '../ledger.js';
import { whyWorks, whyNot } from '../why.js';
import { lineWp } from '../analysis.js';
import { auxEngine } from '../engine.js';
import * as Sound from '../sound.js';
import { $, $$, esc, openOverlay, overlayOpen, layoutBoards, dataChanged, toast } from '../ui.js';
import { UI } from '../icons.js';

let board = null;
let P = null; // the set being played
let S = null; // the puzzle on the board; replaced on every load, so late timers can tell they are stale
let openReviewFn = null;
export const setReviewOpener = (fn) => { openReviewFn = fn; };

const INTRO_MS = 500;
const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const live = (st) => st === S && !!P; // false once the user has moved on or closed the screen
const sideName = (c) => (c === 'w' ? 'White' : 'Black');

function ensureBoard() {
  if (board) return;
  board = new BoardView($('#puzzle-board'), {
    interactive: true,
    getMoves: (sq) => {
      if (!S || S.busy || S.done || S.chess.turn() !== S.p.side) return [];
      const pc = S.chess.get(sq);
      if (!pc || pc.color !== S.chess.turn()) return [];
      return S.chess.moves({ square: sq, verbose: true });
    },
    onMove: (mv) => onUserMove(mv),
  });
}

export async function openPuzzleById(id) {
  const p = await db.get('puzzles', id);
  if (!p) { toast('Puzzle not found'); return; }
  openPuzzleSession([p], { single: true });
}

// list: puzzles to play. results: earlier results for a set being continued (null = not yet played).
// again: returns a new list for "Train again" on the summary.
export function openPuzzleSession(list, { results = null, again = null, single = false } = {}) {
  if (!list.length) { toast('No puzzles ready yet'); return; }
  if (overlayOpen('puzzle')) return;
  ensureBoard();
  P = { list, results: list.map((_, i) => results?.[i] ?? null), again, single, i: 0 };
  openOverlay('puzzle', () => { P = null; S = null; dataChanged('puzzles'); });
  const first = P.results.findIndex((r) => !r);
  load(Math.max(0, first));
}

function showPlayer(on) {
  $('#pz-main').hidden = !on;
  $('#pz-summary').hidden = on;
}

function load(i) {
  const p = P.list[i];
  P.i = i;
  const intro = p.intro?.fen && p.intro?.uci ? p.intro : null;
  const st = S = {
    p, intro, chess: new Chess(p.fen), step: 0, last: null,
    failed: false, usedHint: false, hintLevel: 0, done: false, busy: false, cct: null, engine: null,
  };
  showPlayer(true);
  $('#puzzle').dataset.pid = p.id;
  board.setFlipped(p.side === 'b');
  board.setOverlay({});
  layoutBoards();
  setHeading(`${sideName(p.side)} to move`);
  $('#pz-line').textContent = introLine(p, intro);
  $('#pz-line').hidden = false;
  fb('', '');
  $('#pz-cct').hidden = false;
  renderCct();
  $('#pz-explain').innerHTML = '';
  $('#pz-body').scrollTop = 0;
  renderSegs();
  warmUp(p); // gets the engine started on unproved puzzles while you think

  if (intro && !reducedMotion()) {
    st.busy = true;
    board.set({ fen: intro.fen });
    setTimeout(() => {
      if (!live(st)) return;
      const c = new Chess(intro.fen);
      const m = uciMove(c, intro.uci);
      st.last = m ? { from: m.from, to: m.to } : null;
      if (m) Sound.play(c.inCheck() ? 'check' : m.captured ? 'capture' : 'move');
      board.set({ fen: p.fen, lastMove: st.last, check: checkSquare(st.chess), animate: m ? moveParts(m) : null });
      st.busy = false;
      renderActions();
    }, INTRO_MS);
  } else {
    if (intro) st.last = { from: intro.uci.slice(0, 2), to: intro.uci.slice(2, 4) };
    showPosition();
  }
  renderActions();
}

// One line that says what just happened. It must not give away the pattern.
function introLine(p, intro) {
  const played = intro ? `${sideName(p.side === 'w' ? 'b' : 'w')} just played ${intro.san || intro.uci}.` : '';
  if (p.kind === 'safe' || p.kind === 'best') {
    const task = p.kind === 'safe' ? 'Find a move that keeps everything safe.' : 'Find a better move.';
    return `${played || 'Practice from your game.'} ${p.playedSan ? `You played ${p.playedSan}. ` : ''}${task}`;
  }
  if (played) return played;
  if (p.source === 'mistake' && p.playedSan) return `From your game, where you played ${p.playedSan}.`;
  if (p.source === 'lichess') return 'A position from a real game.';
  return 'A position from one of your games.';
}

function checkSquare(chess) {
  if (!chess.inCheck()) return null;
  for (const row of chess.board()) for (const x of row) if (x && x.type === 'k' && x.color === chess.turn()) return x.square;
  return null;
}
function moveParts(m) {
  const parts = [{ from: m.from, to: m.to }];
  const rank = m.from[1];
  if (m.flags.includes('k')) parts.push({ from: 'h' + rank, to: 'f' + rank });
  if (m.flags.includes('q')) parts.push({ from: 'a' + rank, to: 'd' + rank });
  return parts;
}
function showPosition() {
  board.set({ fen: S.chess.fen(), lastMove: S.last, check: checkSquare(S.chess) });
}
function playUci(uci, animate = true) {
  const m = uciMove(S.chess, uci);
  if (!m) return null;
  Sound.play(S.chess.inCheck() ? 'check' : m.captured ? 'capture' : 'move');
  S.last = { from: m.from, to: m.to };
  board.set({ fen: S.chess.fen(), lastMove: S.last, check: checkSquare(S.chess), animate: animate && !reducedMotion() ? moveParts(m) : null });
  return m;
}

function setHeading(text, kind = '') {
  const h = $('#pz-heading');
  h.textContent = text;
  h.className = kind;
}

function fb(kind, text) {
  const el = $('#pz-feedback');
  el.className = `pz-feedback ${kind}`;
  el.textContent = text;
}

const SEG_WORD = { solved: 'solved', hint: 'solved with a hint', failed: 'missed' };
function segsHtml() {
  return P.results.map((r, i) => `<i class="seg-bit ${(r === 'hint' ? 'hinted' : r) || (i === P.i && !P.ended ? 'now' : 'todo')} ${i === P.i && !P.ended ? 'cur' : ''}"></i>`).join('');
}
function renderSegs() {
  const el = $('#pz-segs');
  if (P.single) { el.innerHTML = ''; el.setAttribute('aria-label', 'Practice puzzle'); return; }
  P.ended = false;
  el.innerHTML = segsHtml();
  const counts = Object.entries(SEG_WORD).map(([k, w]) => [P.results.filter((r) => r === k).length, w]).filter(([n]) => n);
  el.setAttribute('aria-label', `Puzzle ${P.i + 1} of ${P.list.length}. ${counts.map(([n, w]) => `${n} ${w}`).join(', ')}`);
}

// ---------- thinking aids: targets, threat score, what stops it ----------
const RED = 'rgba(214,56,35,.95)', GREEN = 'rgba(129,182,76,.95)', AMBER = 'rgba(255,170,0,.95)';
// Returns { text, marks, arrows } for the position on the board.
function think(kind) {
  const fen = S.chess.fen(), me = S.p.side;
  if (kind === 'targets') {
    const t = targets(fen, me);
    const loose = t.loose.map(pieceName);
    const exits = t.exits.length ? `The king on ${t.king} can step to ${listWords(t.exits)}.` : `The king on ${t.king} has no free square.`;
    return {
      text: `${loose.length ? `Nothing defends the ${listWords(loose)}.` : 'All their pieces are defended.'} ${exits} Which of these can you reach?`,
      marks: [{ sq: t.king, color: AMBER }, ...t.loose.map((x) => ({ sq: x.sq, color: RED }))],
    };
  }
  if (kind === 'score') {
    const l = ledger(fen, me);
    return {
      text: `You ${l.mine.length}, them ${l.theirs.length}. You threaten ${threatsText(l.mine, { hide: true })}. They threaten ${threatsText(l.theirs)}. ${scoreAdvice(l)}`,
      marks: l.mine.filter((x) => x.kind === 'win').map((x) => ({ sq: x.sq, color: GREEN })),
      arrows: l.theirs.filter((x) => x.from).map((x) => ({ from: x.from, to: x.to, color: RED })),
    };
  }
  const { items, shared } = blockers(fen);
  if (!items.length) return { text: 'No threat is one step away. Go back to the targets and ask which square your pieces need.' };
  return {
    text: `${items.map((i) => i.text).join(' ')}${shared ? ` ${shared.sq} comes up ${shared.n} times, so start there.` : ' Which of these can you change?'}`,
    marks: [...new Set(items.flatMap((i) => i.squares))].map((sq) => ({ sq, color: sq === shared?.sq ? RED : AMBER })),
  };
}
function renderCct() {
  $$('#pz-cct [data-cct]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.cct === S.cct));
  S.aid = S.cct && !S.done && S.chess.turn() === S.p.side ? think(S.cct) : null;
  $('#pz-cct-note').textContent = S.aid?.text || '';
  renderMarks();
}
function renderMarks() {
  const marks = [], arrows = [];
  if (!S.done) {
    marks.push(...(S.aid?.marks || []));
    arrows.push(...(S.aid?.arrows || []));
    const uci = S.p.solution[S.step];
    if (uci && S.hintLevel === 2) marks.push({ sq: uci.slice(0, 2), color: 'rgba(40,120,220,.95)' });
    if (uci && S.hintLevel === 3) arrows.push({ from: uci.slice(0, 2), to: uci.slice(2, 4) });
  }
  board.setOverlay({ marks, arrows });
}
$('#pz-cct').addEventListener('click', (e) => {
  const b = e.target.closest('[data-cct]');
  if (!b || !S || S.done || S.busy) return;
  S.cct = S.cct === b.dataset.cct ? null : b.dataset.cct;
  renderCct();
});

// ---------- hints: idea, piece, move ----------
const HINT_LABEL = ['Hint', 'Show the piece', 'Show the move', 'Hint'];
function hint() {
  const uci = S.p.solution[S.step];
  if (!uci || S.busy || S.done || S.hintLevel >= 3) return;
  S.usedHint = true;
  S.hintLevel++;
  if (S.hintLevel === 1) {
    fb('info', THEMES[S.p.themes[0]]?.hint || 'Name the targets first, then ask what stops you reaching them.');
  } else if (S.hintLevel === 2) {
    const pc = S.chess.get(uci.slice(0, 2));
    fb('info', `Look at your ${PIECE_NAME[pc?.type] || 'piece'} on ${uci.slice(0, 2)}.`);
  } else {
    fb('info', `The move goes from ${uci.slice(0, 2)} to ${uci.slice(2, 4)}.`);
  }
  renderMarks();
  renderActions();
}

// ---------- moves ----------
async function onUserMove(mv) {
  const st = S;
  if (!st) return;
  if (!mv || st.done || st.busy) { showPosition(); renderMarks(); return; } // cancelled promotion
  const fenBefore = st.chess.fen();
  const lastBefore = st.last;
  const uci = mv.from + mv.to + (mv.promotion || '');
  st.busy = true;
  const m = playUci(uci, false);
  if (!m) { st.busy = false; return; }
  board.setOverlay({});
  renderActions();

  const expected = st.p.solution[st.step];
  let res;
  if (uci === expected) res = { ok: true, exact: true };
  else {
    fb('info', 'Checking that move…');
    try { res = await checkMove(st.p, fenBefore, uci, st.step); }
    catch (e) { console.error(e); res = { ok: false, error: true }; }
  }
  if (!live(st)) return;

  if (!res.ok) {
    if (!res.error) { st.wrong ||= { fen: fenBefore, uci, right: st.p.solution[st.step] }; st.failed = true; record(st, false); }
    Sound.play('illegal');
    fb('bad', res.error ? 'That move could not be checked. Try again.' : `${m.san} is not the move. Try again.`);
    await wait(700);
    if (!live(st) || st.done) return;
    st.chess = new Chess(fenBefore);
    st.last = lastBefore;
    st.busy = false;
    showPosition();
    renderMarks();
    renderActions();
    return;
  }

  if (!res.exact || res.final || st.step + 1 >= st.p.solution.length) {
    finish(st, st.failed ? 'Solved, after a miss' : res.exact ? 'Correct' : `${m.san} works too`);
    return;
  }
  st.step++;
  st.hintLevel = 0;
  fb('ok', `${m.san} is right. Keep going.`);
  await wait(450);
  if (!live(st) || st.done) return;
  playUci(st.p.solution[st.step]);
  st.step++;
  if (st.step >= st.p.solution.length) { finish(st, st.failed ? 'Solved, after a miss' : 'Correct'); return; }
  st.busy = false;
  renderCct();
  renderActions();
}

async function giveUp() {
  const st = S;
  if (!st || st.done || st.busy) return;
  st.failed = true;
  st.busy = true;
  record(st, false);
  fb('info', 'Here is the solution.');
  board.setOverlay({});
  renderActions();
  while (st.step < st.p.solution.length) {
    if (!playUci(st.p.solution[st.step])) break;
    st.step++;
    await wait(650);
    if (!live(st)) return;
  }
  finish(st, 'Solution shown');
}

// The first outcome of a puzzle counts: the first wrong move, giving up, or solving it.
async function record(st, success) {
  const i = P.i;
  if (P.results[i]) return;
  P.results[i] = success ? (st.usedHint ? 'hint' : 'solved') : 'failed';
  renderSegs();
  try { await recordResult(st.p, success, { usedHint: st.usedHint }); }
  catch (e) { console.error(e); toast('Could not save that result'); }
}

function finish(st, title) {
  st.done = true;
  st.busy = false;
  const ok = !st.failed;
  record(st, ok);
  Sound.play(ok ? 'promote' : 'end');
  board.setOverlay({});
  setHeading(title, ok ? 'ok' : 'bad');
  $('#pz-line').hidden = true;
  fb('', '');
  $('#pz-cct').hidden = true;
  renderExplain(st.p);
  explainWhy(st);
  $('#pz-body').scrollTop = 0;
  renderActions();
}

function renderExplain(p) {
  const pattern = p.themes.map((t) => THEMES[t]?.label || t).join(', ');
  const tag = (p.tags || []).find((t) => TAGS[t]) || Object.keys(TAGS).filter((t) => TAGS[t].theme === p.themes[0])
    .sort((a, b) => (TAGS[b].group === 'Finding wins') - (TAGS[a].group === 'Finding wins'))[0]; // you are the one finding the win here
  const habit = tag ? TAGS[tag].habit : THEMES[p.themes[0]]?.hint;
  const line = solutionText(p);
  $('#pz-explain').innerHTML = `
    <h2 class="pz-pattern">${esc(pattern)}</h2>
    ${line ? `<p class="pz-solution"><b>Solution</b> ${esc(line)}</p>` : ''}
    <div id="pz-why" aria-live="polite"><p class="muted small"><span class="spin"></span> Working out why…</p></div>
    ${p.note ? `<p class="muted">${esc(p.note)}</p>` : ''}
    ${habit ? `<div class="habit-card"><b>Habit</b>${esc(habit)}</div>` : ''}
    <div id="pz-engine"><button class="btn btn-secondary btn-sm" data-eng="go">Show engine lines</button></div>`;
}

// Why the answer works, and why your first wrong try (or the move you played in the game) does not.
async function explainWhy(st) {
  const p = st.p;
  let at = st.wrong;
  if (!at) {
    at = { fen: p.fen, uci: null, right: p.solution[0] };
    if (p.source === 'mistake' && p.playedSan) {
      try { const m = new Chess(p.fen).move(p.playedSan); at.uci = m.from + m.to + (m.promotion || ''); } catch { /* not from this position */ }
      if (at.uci === at.right) at.uci = null;
    }
  }
  const after = async (uci) => {
    const c = new Chess(at.fen);
    if (!uciMove(c, uci) || c.isGameOver()) return null;
    return (await auxEngine.analyze(c.fen(), { depth: 14, multiPV: 1 })).lines[0] || null;
  };
  let html = '';
  try {
    const good = await after(at.right);
    if (!live(st)) return;
    const bad = at.uci ? await after(at.uci) : null;
    if (!live(st)) return;
    const goodSan = uciMove(new Chess(at.fen), at.right)?.san;
    const parts = [
      ['good', whyWorks(at.fen, at.right, good)],
      ['bad', at.uci ? whyNot(at.fen, at.uci, bad, { goodSan, stillWinning: !!bad && 100 - (lineWp(bad) ?? 50) >= 65 }) : null],
    ];
    html = parts.filter(([, w]) => w).map(([k, w]) => `<section class="why ${k}"><h3>${esc(w.title)}</h3><p>${esc(w.text)}</p>${w.line ? `<p class="why-line">${esc(w.line)}</p>` : ''}</section>`).join('');
  } catch (e) { console.error('could not explain', e); }
  const el = $('#pz-why');
  if (live(st) && el) el.innerHTML = html;
}

function solutionText(p) {
  const c = new Chess(p.fen);
  const out = [];
  let num = +p.fen.split(' ')[5] || 1;
  for (const u of p.solution) {
    const m = uciMove(c, u);
    if (!m) break;
    out.push(`${m.color === 'w' ? `${num}. ` : out.length ? '' : `${num}... `}${m.san}`);
    if (m.color === 'b') num++;
  }
  return out.join(' ');
}

// ---------- buttons ----------
const nextIndex = () => {
  const after = P.results.findIndex((r, i) => i > P.i && !r);
  return after >= 0 ? after : P.results.findIndex((r) => !r);
};

function renderActions() {
  const a = $('#pz-actions');
  if (!S) return;
  if (!S.done) {
    a.innerHTML = `
      <button class="btn btn-secondary" data-pz="giveup" ${S.busy ? 'disabled' : ''}>Give up</button>
      <button class="btn btn-secondary" data-pz="hint" ${S.busy || S.hintLevel >= 3 ? 'disabled' : ''}>${UI.hint} ${HINT_LABEL[S.hintLevel]}</button>`;
    return;
  }
  const p = S.p;
  const url = /^https:\/\/lichess\.org\//.test(p.url || '') ? p.url : null;
  const link = p.gameId
    ? (openReviewFn && !overlayOpen('review') ? '<button class="btn btn-secondary" data-pz="game">Open game</button>' : '')
    : url ? `<a class="btn btn-secondary" href="${esc(url)}" target="_blank" rel="noopener">View on Lichess</a>` : '';
  const primary = P.single ? ['done', 'Done'] : nextIndex() >= 0 ? ['next', 'Next'] : ['summary', 'Next'];
  a.innerHTML = `
    <button class="btn btn-secondary" data-pz="retry">${UI.retry} Try again</button>
    ${link}
    <button class="btn btn-primary" data-pz="${primary[0]}">${primary[1]}</button>`;
}

$('#pz-actions').addEventListener('click', (e) => {
  const b = e.target.closest('[data-pz]');
  if (!b || !P || !S) return;
  const act = b.dataset.pz;
  if (act === 'hint') hint();
  if (act === 'giveup') giveUp();
  if (act === 'next') load(nextIndex());
  if (act === 'summary') showSummary();
  if (act === 'retry') load(P.i);
  if (act === 'done') history.back();
  if (act === 'game' && openReviewFn) openReviewFn(S.p.gameId, { ply: S.p.source === 'game' ? S.p.ply - 1 : S.p.ply });
});

// ---------- end of set ----------
function showSummary() {
  S = null;
  P.ended = true;
  const total = P.results.length;
  const count = (k) => P.results.filter((r) => r === k).length;
  const hinted = count('hint'), missed = count('failed');
  const byTheme = new Map();
  P.list.forEach((p, i) => {
    const t = p.themes[0];
    byTheme.set(t, (byTheme.get(t) ?? true) && P.results[i] === 'solved');
  });
  const names = (good) => [...byTheme].filter(([, ok]) => ok === good).map(([t]) => THEMES[t]?.label || t);
  const block = (title, list) => (list.length ? `<h2>${title}</h2><ul>${list.map((n) => `<li>${esc(n)}</li>`).join('')}</ul>` : '');
  $('#pz-segs').innerHTML = '';
  $('#pz-segs').setAttribute('aria-label', 'Set finished');
  $('#pz-summary').innerHTML = `
    <div class="pz-sum-body">
      <h1 tabindex="-1">${count('solved') + hinted} of ${total} solved</h1>
      <div class="pz-segs" aria-hidden="true">${segsHtml()}</div>
      <p class="muted">${count('solved')} clean, ${hinted} with a hint, ${missed} missed.</p>
      ${block('Went well', names(true))}
      ${block('Repeat these', names(false))}
    </div>
    <div class="pz-actions">
      ${P.again ? '<button class="btn btn-secondary" data-sum="again">Train again</button>' : ''}
      <button class="btn btn-primary" data-sum="done">Done</button>
    </div>`;
  showPlayer(false);
  $('#pz-summary h1').focus();
  Sound.play('end');
}

$('#pz-summary').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-sum]');
  if (!b || !P || b.disabled) return;
  if (b.dataset.sum === 'done') { history.back(); return; }
  const session = P;
  b.disabled = true;
  let list = [];
  try { list = await session.again(); } catch (err) { console.error(err); }
  if (P !== session) return;
  if (!list.length) { b.disabled = false; toast('No more puzzles ready. Get more from the Train tab.'); return; }
  P.list = list;
  P.results = list.map(() => null);
  load(0);
});

// ---------- engine lines (after the puzzle) ----------
// The engine scores for the side to move, which is you. sign is -1 only for White's-side scores as Black.
const fmtEv = (l, sign) => {
  if (l.mate != null) return (l.mate * sign > 0 ? '+' : '−') + 'M' + Math.abs(l.mate);
  const v = (l.cp * sign) / 100;
  return (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(1);
};
function engineMoves(fen, pv) {
  const c = new Chess(fen), out = [];
  for (const u of pv.slice(0, 10)) { const m = uciMove(c, u); if (!m) break; out.push(m); }
  return out;
}
function renderEngine() {
  const el = $('#pz-engine');
  const E = S?.engine;
  if (!el || !E) return;
  el.innerHTML = E.lines.map((ln, li) => {
    let num = +E.fen.split(' ')[5] || 1;
    let html = '';
    ln.moves.forEach((m, i) => {
      if (m.color === 'w' || i === 0) html += `<span class="n">${num}${m.color === 'w' ? '.' : '...'}</span>`;
      if (m.color === 'b') num++;
      html += `<button class="m ${E.cur && E.cur[0] === li && E.cur[1] === i + 1 ? 'cur' : ''}" data-eng-m="${li}:${i + 1}">${esc(m.san)}</button>`;
    });
    return `<div class="eng-line"><span class="coach-eval ${ln.neg ? 'neg' : ''}">${esc(ln.ev)}</span><div class="bl-moves">${html}</div></div>`;
  }).join('') + `<div class="eng-nav"><button class="btn btn-secondary btn-sm" data-eng-step="-1">${UI.prev} Previous</button><button class="btn btn-secondary btn-sm" data-eng-step="1">Next move ${UI.next}</button></div>
    <p class="muted small">${E.note} Step through with the buttons, or tap a move.</p>`;
}
function engineGo(li, step) {
  const E = S.engine;
  const ln = E.lines[li];
  step = Math.max(0, Math.min(ln.moves.length, step));
  const c = new Chess(E.fen);
  let last = null;
  for (let i = 0; i < step; i++) last = c.move({ from: ln.moves[i].from, to: ln.moves[i].to, promotion: ln.moves[i].promotion });
  board.setOverlay({});
  board.set({ fen: c.fen(), lastMove: last ? { from: last.from, to: last.to } : null, check: checkSquare(c) });
  E.cur = [li, step];
  renderEngine();
}
async function showEngine(btn) {
  const st = S;
  const fen = st.p.fen;
  btn.disabled = true;
  btn.innerHTML = '<span class="spin"></span> Asking Stockfish…';
  try {
    const res = await auxEngine.analyze(fen, { depth: 16, multiPV: 3 });
    if (!live(st)) return;
    const mine = settings.get().scoreSide === 'mine';
    const sign = mine || st.p.side === 'w' ? 1 : -1;
    st.engine = {
      fen, cur: null, note: mine ? 'Plus means you are better.' : 'Plus means White is better.',
      lines: res.lines.filter((l) => l.pv?.length).map((l) => ({
        ev: fmtEv(l, sign),
        neg: (l.mate ?? l.cp) * sign < 0,
        moves: engineMoves(fen, l.pv),
      })),
    };
    renderEngine();
  } catch (e) {
    if (!live(st)) return;
    btn.disabled = false;
    btn.textContent = 'Show engine lines';
    toast('Engine failed: ' + e.message);
  }
}
$('#pz-explain').addEventListener('click', (e) => {
  if (!S) return;
  const go = e.target.closest('[data-eng="go"]');
  if (go) { showEngine(go); return; }
  if (!S.engine) return;
  const step = e.target.closest('[data-eng-step]');
  if (step) {
    const [li, n] = S.engine.cur || [0, 0];
    engineGo(li, n + Number(step.dataset.engStep));
    return;
  }
  const mv = e.target.closest('[data-eng-m]');
  if (mv) {
    const [li, n] = mv.dataset.engM.split(':').map(Number);
    engineGo(li, n);
  }
});
