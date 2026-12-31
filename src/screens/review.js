// Game Review overlay: eval bar, labelled moves, coach explanations and thinking habits.
import { gameRating } from '../rating.js';
import { ledger, threatsText } from '../ledger.js';
import { Chess } from '../chess.js';
import { BoardView } from '../board.js';
import { CLASSES, CLASS_ORDER, classIcon, UI } from '../icons.js';
import { buildGame } from '../analysis.js';
import { explain, THINKING_STEPS, TAGS, ERROR_CLASSES } from '../coach.js';
import { uciToSan } from '../motifs.js';
import { db, settings } from '../db.js';
import { enqueue, onQueue, state as qstate } from '../analyzer.js';
import { $, esc, openOverlay, overlayOpen, dataChanged, toast, layoutBoards } from '../ui.js';
import { openPuzzleById } from './puzzle.js';

let board = null;
let R = null;
let unsub = null;

export async function openReview(gameId, { ply = null } = {}) {
  const game = await db.get('games', gameId);
  if (!game) { toast('Game not found'); return; }
  if (!board) board = new BoardView($('#review-board'));
  const { fens, moves } = buildGame(game.sans, game.startFen);
  R = { game, fens, moves, idx: 0, line: null, flipped: game.userColor === 'b', data: null, explainCache: new Map(), tab: 'coach' };
  board.setFlipped(R.flipped);
  openOverlay('review', () => { if (R?.practised) dataChanged('puzzles'); R = null; unsub?.(); unsub = null; });
  setTab('coach');
  const a = await db.get('analyses', gameId);
  if (a) {
    loaded(a, ply);
  } else {
    $('#rv-progress').hidden = false;
    setProgress(0, 'Waiting for Stockfish…');
    render();
    unsub?.();
    unsub = onQueue(async (s) => {
      if (!R || R.game.id !== gameId) return;
      if (s.current?.id === gameId) setProgress(s.progress, `Analysing move ${Math.max(1, Math.ceil((s.progress * fens.length) / 2))} of ${Math.ceil((fens.length - 1) / 2)}…`);
      if (s.lastDone === gameId || (!s.running && !s.current)) {
        const done = await db.get('analyses', gameId);
        if (done && R && !R.data) { unsub?.(); unsub = null; loaded(done, ply); }
      }
    });
    enqueue([gameId], { front: true });
    if (qstate.current && qstate.current.id !== gameId) setProgress(0, `Finishing another game first (vs ${qstate.current.white === R.game.white ? qstate.current.black : qstate.current.white})…`);
  }
}

function loaded(a, ply) {
  if (!R) return;
  R.data = a;
  R.game.userColor = R.game.userColor || null;
  $('#rv-progress').hidden = true;
  R.idx = ply != null ? Math.min(R.fens.length - 1, ply + 1) : 0;
  setTab(ply != null ? 'coach' : 'summary');
  render();
}

function setProgress(p, label) {
  $('#rv-progress-fill').style.width = `${Math.round(p * 100)}%`;
  $('#rv-progress-label').textContent = label;
}

function setTab(t) {
  if (R) R.tab = t;
  $('#rv-body').dataset.tab = t;
  $('#rv-tabs').querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.rvtab === t));
  if (R) { renderGraph(); renderMoves(); }
}
$('#rv-tabs').addEventListener('click', (e) => { const b = e.target.closest('[data-rvtab]'); if (b) setTab(b.dataset.rvtab); });

// ---------------- rendering ----------------
// Stored scores are from White's side. Shown from yours when that is the setting and we know your colour.
const flipScores = () => settings.get().scoreSide === 'mine' && R.game.userColor === 'b';
function fmtEval(ev) {
  if (!ev) return '';
  if (ev.mateDone) return ev.mateDone === 'w' ? '1-0' : '0-1';
  const sign = flipScores() ? -1 : 1;
  if (ev.mate != null) return (ev.mate * sign > 0 ? '+' : '−') + 'M' + Math.abs(ev.mate);
  const v = (ev.cp * sign) / 100;
  return (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(Math.abs(v) >= 10 ? 0 : 1);
}
function barText(ev) {
  if (ev.mateDone) return ev.mateDone === 'w' ? '1-0' : '0-1';
  if (ev.mate != null) return 'M' + Math.abs(ev.mate);
  const v = Math.abs(ev.cp / 100);
  return v.toFixed(v >= 10 ? 0 : 1);
}
function kingInCheck(fen) {
  const c = new Chess(fen);
  if (!c.inCheck()) return null;
  for (const row of c.board()) for (const p of row) if (p && p.type === 'k' && p.color === c.turn()) return p.square;
  return null;
}

function render() {
  if (!R) return;
  layoutBoards();
  const { fens, moves, idx, data } = R;
  const m = moves[idx - 1];
  let arrows = [], badge = null;
  if (R.line) {
    const L = R.line;
    const lm = L.moves[L.step - 1];
    board.set({ fen: L.fens[L.step], lastMove: lm ? { from: lm.from, to: lm.to } : null, check: kingInCheck(L.fens[L.step]), animate: L.animate && lm ? [{ from: lm.from, to: lm.to }] : null });
    L.animate = false;
    if (L.step === 0 && L.moves[0]) arrows.push({ from: L.moves[0].from, to: L.moves[0].to });
    if (L.step === 1) badge = { sq: L.moves[0].to, svg: classIcon('best') };
  } else {
    board.set({ fen: fens[idx], lastMove: m ? { from: m.from, to: m.to } : null, check: kingInCheck(fens[idx]), animate: R.animate && m ? [{ from: m.from, to: m.to }] : null });
    R.animate = false;
    if (data && m) {
      const c = data.cls[idx - 1];
      badge = { sq: m.to, svg: classIcon(c) };
      const best = data.pos[idx - 1].best;
      if (best && !['best', 'brilliant', 'great', 'book'].includes(c)) arrows.push({ from: best.slice(0, 2), to: best.slice(2, 4) });
      // show the opponent's punishing reply too
      const refut = data.pos[idx]?.pv?.[0];
      if (refut && ['mistake', 'blunder', 'miss'].includes(c)) arrows.push({ from: refut.slice(0, 2), to: refut.slice(2, 4), color: 'rgba(250,65,45,.75)' });
    }
  }
  board.setOverlay({ arrows, badge });
  renderPlayers();
  renderEvalBar();
  renderCoach();
  renderBestLine();
  renderThink();
  renderKeyNav();
  renderGraph();
  renderSummary();
  renderMoves();
}

function renderPlayers() {
  const g = R.game, a = R.data;
  const strip = (c) => {
    const name = c === 'w' ? g.white : g.black;
    const elo = c === 'w' ? g.whiteElo : g.blackElo;
    const acc = a?.acc?.[c];
    return `<span>${esc(name)}</span>${elo ? `<span class="elo">(${elo})</span>` : ''}${g.userColor === c ? '<span class="you">You</span>' : ''}${acc != null ? `<span class="acc ${c}">${acc.toFixed(1)}</span>` : ''}`;
  };
  $('#rv-top-player').innerHTML = strip(R.flipped ? 'w' : 'b');
  $('#rv-bottom-player').innerHTML = strip(R.flipped ? 'b' : 'w');
}

function renderEvalBar() {
  const bar = $('#eval-bar');
  bar.classList.toggle('flipped', R.flipped);
  const p = R.data?.pos[R.line ? R.line.base : R.idx];
  const wp = p ? p.wpW : 50;
  $('#eval-fill').style.height = `${Math.max(2, Math.min(98, wp))}%`;
  const t = $('#eval-text');
  t.textContent = p ? barText(p.evalW) : '';
  t.classList.toggle('top', !(wp >= 50));
}

function getExplain(idx) {
  if (!R.explainCache.has(idx)) {
    const a = R.data;
    R.explainCache.set(idx, explain({
      fens: R.fens, moves: R.moves, pos: a.pos, cls: a.cls, idx, userColor: R.game.userColor,
      clockMs: R.game.clocks?.[idx - 1] ?? null, baseMs: R.game.baseMs, phase: a.phases?.[idx - 1],
    }));
  }
  return R.explainCache.get(idx);
}

function renderCoach() {
  const { idx, moves, data } = R;
  const badge = $('#rv-coach-badge'), line = $('#rv-coach-line'), sub = $('#rv-coach-sub'), ev = $('#rv-coach-eval'), pts = $('#rv-points');
  pts.innerHTML = '';
  if (R.line) {
    const p = data.pos[R.line.base];
    badge.innerHTML = classIcon('best');
    line.innerHTML = `<span style="color:${CLASSES.best.color}">Best move: ${esc(R.line.moves[0].san)}</span>`;
    sub.textContent = `Engine line, move ${R.line.step} of ${R.line.moves.length}`;
    ev.textContent = fmtEval(p.evalW);
    ev.classList.toggle('neg', p.wpW < 50 !== flipScores());
    return;
  }
  if (idx === 0) {
    badge.innerHTML = '';
    line.textContent = R.data ? 'Ready — step through your game' : 'Analysing…';
    const myAcc = data && R.game.userColor ? data.acc[R.game.userColor] : null;
    sub.textContent = data ? `${data.opening || 'Opening'}${myAcc != null ? ` · your accuracy ${myAcc.toFixed(1)} · you played like ${gameRating(myAcc)}` : ''}. Use the next button or jump to your mistakes below.` : '';
    ev.textContent = '';
    return;
  }
  const m = moves[idx - 1];
  const moveNo = `${Math.ceil(idx / 2)}${m.color === 'w' ? '.' : '...'} ${m.san}`;
  if (!data) { badge.innerHTML = ''; line.textContent = moveNo; sub.textContent = 'Analysing…'; ev.textContent = ''; return; }
  const c = data.cls[idx - 1];
  const info = CLASSES[c];
  badge.innerHTML = classIcon(c);
  line.innerHTML = `<span style="color:${info.color}">${esc(m.san)} is ${info.article}</span>`;
  const after = data.pos[idx];
  sub.textContent = after.evalW.mateDone ? 'Checkmate!' : after.evalW.mate != null ? `Mate in ${Math.abs(after.evalW.mate)} for ${after.evalW.mate > 0 ? 'White' : 'Black'}` : moveNo;
  ev.textContent = fmtEval(after.evalW);
  const wAhead = after.evalW.mateDone ? after.evalW.mateDone === 'w' : after.wpW >= 50;
  ev.classList.toggle('neg', !wAhead !== flipScores());
  const ex = getExplain(idx);
  pts.innerHTML = ex.points.map((p) => `<div class="pt ${p.k}">${esc(p.t)}</div>`).join('');
}

function isMyError(i) {
  const m = R.moves[i];
  const c = R.data?.cls[i];
  return ERROR_CLASSES.includes(c) && (!R.game.userColor || m.color === R.game.userColor);
}

// The threat score before your move, after it, and after the better move.
function scoreTable(i) {
  const m = R.moves[i], me = m.color;
  const row = (label, fen) => {
    const l = ledger(fen, me);
    return `<tr><th scope="row">${esc(label)}</th><td class="sc">${l.mine.length}–${l.theirs.length}</td><td>You: ${esc(threatsText(l.mine))}<br>Them: ${esc(threatsText(l.theirs))}</td></tr>`;
  };
  const rows = [row('Before', R.fens[i]), row(`After ${m.san}`, R.fens[i + 1])];
  const best = R.data.pos[i].best;
  if (best && best.slice(0, 4) !== m.from + m.to) {
    const c = new Chess(R.fens[i]);
    try { const b = c.move({ from: best.slice(0, 2), to: best.slice(2, 4), promotion: best[4] }); rows.push(row(`After ${b.san}`, c.fen())); } catch { /* skip */ }
  }
  return `<table class="score-t"><caption>Threat score, you first</caption><tbody>${rows.join('')}</tbody></table>`;
}

function renderThink() {
  const el = $('#rv-think');
  if (!R.data || R.line || R.idx < 1 || !isMyError(R.idx - 1)) { el.innerHTML = ''; return; }
  const ex = getExplain(R.idx);
  if (!ex.habits.length) { el.innerHTML = ''; return; }
  const failing = new Set(THINKING_STEPS.filter((s) => s.tags.some((t) => ex.tags.includes(t))).map((s) => s.key));
  const lead = ex.habits[0];
  el.innerHTML = `
    <details class="think-d" ${R.thinkOpen ? 'open' : ''}>
      <summary><span class="ico"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18h6M10 21h4M12 3a6 6 0 00-4 10.5c.7.7 1 1.5 1 2.5h6c0-1 .3-1.8 1-2.5A6 6 0 0012 3z"/></svg></span><span class="think-t"><b>How to think about it</b><small>${esc(lead.label)}</small></span><span class="chev"></span></summary>
      <div class="think-body">
        <div data-score>${R.thinkOpen ? scoreTable(R.idx - 1) : ''}</div>
        ${ex.habits.map((h) => `<div class="habit-card"><b>${esc(h.label)}</b>${esc(h.t)}</div>`).join('')}
        <div class="ask">Next time, ask yourself:<span>${ex.questions.map((q) => `“${esc(q)}”`).join('<br>')}</span></div>
        <div class="steps">${THINKING_STEPS.map((s, i) => `<div class="step ${failing.has(s.key) ? 'fail' : ''}"><b>${i + 1}. ${s.title}</b>${s.text}</div>`).join('')}</div>
      </div>
    </details>
    ${overlayOpen('puzzle') ? '' : `<button class="btn btn-primary btn-block" data-practice="${R.idx - 1}">Practise this position</button>`}`;
  el.querySelector('details').addEventListener('toggle', (e) => {
    R.thinkOpen = e.target.open;
    const box = e.target.querySelector('[data-score]'); // worked out only when opened: it takes a moment on a phone
    if (e.target.open && !box.innerHTML) box.innerHTML = scoreTable(R.idx - 1);
  });
}

$('#rv-think').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-practice]');
  if (!b || !R) return;
  const ply = +b.dataset.practice;
  const base = `pz:${R.game.id}:${ply}`;
  const ids = [`${base}:find`, `${base}:safe`];
  for (const id of ids) {
    if (await db.get('puzzles', id)) { R.practised = true; openPuzzleById(id); return; }
  }
  toast('No practice puzzle for this move yet');
});

function myErrorPlies() {
  if (!R.data) return [];
  const out = [];
  R.data.cls.forEach((c, i) => { if (isMyError(i) && c !== 'inaccuracy') out.push(i); });
  return out;
}

function renderKeyNav() {
  const el = $('#rv-keynav');
  const list = myErrorPlies();
  if (!R.data || !list.length) { el.innerHTML = ''; return; }
  const cur = R.idx - 1;
  const prev = [...list].reverse().find((i) => i < cur);
  const next = list.find((i) => i > cur);
  el.innerHTML = `
    <span class="kn-label">Mistakes</span>
    <button class="kn-btn" data-key="${prev ?? ''}" ${prev == null ? 'disabled' : ''} aria-label="Previous mistake">‹ Prev</button>
    <button class="kn-btn" data-key="${next ?? ''}" ${next == null ? 'disabled' : ''} aria-label="Next mistake">Next ›</button>`;
}
$('#rv-keynav').addEventListener('click', (e) => {
  const b = e.target.closest('[data-key]');
  if (b && b.dataset.key !== '') go(+b.dataset.key + 1);
});

function renderGraph() {
  const svg = $('#rv-graph');
  const w = Math.max(100, svg.clientWidth || 300), h = svg.clientHeight || 84;
  svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
  const data = R.data;
  const N = R.fens.length - 1;
  if (!data || N < 1) { svg.innerHTML = `<line x1="0" x2="${w}" y1="${h / 2}" y2="${h / 2}" stroke="#6b6966" stroke-width="1"/>`; return; }
  const x = (i) => (i / N) * w;
  const y = (wp) => h - (Math.max(0, Math.min(100, wp)) / 100) * h;
  const pts = data.pos.map((p, i) => `${x(i).toFixed(1)},${y(p.wpW).toFixed(1)}`);
  let html = `<polygon fill="#fff" points="0,${h} ${pts.join(' ')} ${w},${h}"/>`;
  html += `<line x1="0" x2="${w}" y1="${h / 2}" y2="${h / 2}" stroke="#8b8987" stroke-width="1" stroke-dasharray="3 3" opacity=".6"/>`;
  html += `<line x1="${x(R.idx)}" x2="${x(R.idx)}" y1="0" y2="${h}" stroke="#81b64c" stroke-width="2"/>`;
  data.cls.forEach((c, i) => {
    if (!['brilliant', 'great', 'mistake', 'miss', 'blunder'].includes(c)) return;
    html += `<circle cx="${x(i + 1)}" cy="${y(data.pos[i + 1].wpW)}" r="4" fill="${CLASSES[c].color}" stroke="#262522" stroke-width="1.5"/>`;
  });
  svg.innerHTML = html;
}

function renderSummary() {
  const el = $('#rv-summary');
  const d = R.data;
  if (!d) { el.innerHTML = ''; return; }
  const fmt = (a) => (a == null ? '–' : a.toFixed(1));
  const g = R.game;
  let html = `
    <div class="acc-row"><div class="acc-label">Accuracy</div><div class="acc-box w">${fmt(d.acc.w)}</div><div class="acc-box b">${fmt(d.acc.b)}</div></div>
    <div class="acc-sub"><div></div><div>${esc(g.white.slice(0, 10))}</div><div>${esc(g.black.slice(0, 10))}</div></div>
    <div class="acc-row"><div class="acc-label">Played like</div><div class="acc-box w">${gameRating(d.acc.w) ?? '–'}</div><div class="acc-box b">${gameRating(d.acc.b) ?? '–'}</div></div>
    <p class="fine played-note">The rating this game's accuracy looks like. An estimate, not your official rating.</p>`;
  for (const c of CLASS_ORDER) {
    const w = d.counts.w[c] || 0, b = d.counts.b[c] || 0;
    const col = CLASSES[c].color;
    html += `<div class="cls-row"><div class="lbl">${classIcon(c)}${CLASSES[c].label}</div><div class="cnt ${w ? '' : 'zero'}" style="color:${col}">${w}</div><div class="cnt ${b ? '' : 'zero'}" style="color:${col}">${b}</div></div>`;
  }
  el.innerHTML = html;
}

function renderMoves() {
  const el = $('#rv-moves');
  const { moves, data, idx } = R;
  $('#rv-opening').textContent = data?.opening ? `Opening: ${data.opening}` : '';
  let html = '';
  for (let i = 0; i < moves.length; i += 2) {
    html += `<div class="num">${i / 2 + 1}.</div>`;
    for (const j of [i, i + 1]) {
      if (j >= moves.length) { html += '<div></div>'; continue; }
      const icon = data ? classIcon(data.cls[j]) : '';
      html += `<div class="mv ${idx === j + 1 ? 'cur' : ''}" data-i="${j + 1}" role="button" tabindex="0">${icon}<span>${esc(moves[j].san)}</span></div>`;
    }
  }
  if (R.game.result && R.game.result !== '*') html += `<div></div><div class="mv" style="cursor:default;color:var(--muted)">${esc(R.game.result)}</div><div></div>`;
  el.innerHTML = html;
  const cur = el.querySelector('.cur');
  if (cur && R.tab === 'moves') cur.scrollIntoView({ block: 'nearest' });
}

// ---------------- engine line ----------------
const LINE_PLIES = 10;
function buildLine(base) {
  const pv = R.data.pos[base].pv || [];
  const c = new Chess(R.fens[base]);
  const fens = [c.fen()], moves = [];
  for (const uci of pv.slice(0, LINE_PLIES)) {
    try { moves.push(c.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] })); fens.push(c.fen()); } catch { break; }
  }
  return { base, step: 0, fens, moves, animate: false };
}
function showLine() {
  if (!R?.data || R.idx < 1) return;
  R.line = buildLine(R.idx - 1);
  if (!R.line.moves.length) { R.line = null; return; }
  lineStep(1);
}
function lineStep(n) {
  const L = R.line;
  if (!L) return;
  n = Math.max(0, Math.min(L.moves.length, n));
  L.animate = n === L.step + 1;
  L.step = n;
  render();
}
function exitLine() { R.line = null; render(); }

function renderBestLine() {
  const el = $('#rv-bestline');
  const { idx, data } = R;
  if (!data || idx < 1 || !data.pos[idx - 1].best || !data.pos[idx - 1].pv?.length) { el.innerHTML = ''; return; }
  const c = data.cls[idx - 1];
  if (!R.line) {
    const label = ['best', 'brilliant', 'great', 'book'].includes(c) ? 'Show engine line' : `Show best: ${uciToSan(R.fens[idx - 1], data.pos[idx - 1].best)}`;
    el.innerHTML = `<div class="bl-actions"><button class="bl-link" data-bl="show">${esc(label)} →</button></div>`;
    return;
  }
  const L = R.line;
  let num = +L.fens[0].split(' ')[5];
  let html = '';
  L.moves.forEach((m, i) => {
    if (m.color === 'w' || i === 0) {
      if (i > 0) html += '</span>';
      html += `<span class="g"><span class="n">${num}${m.color === 'w' ? '.' : '...'}</span>`;
    }
    if (m.color === 'b') num++;
    html += `<span class="m ${L.step === i + 1 ? 'cur' : ''}" data-step="${i + 1}">${esc(m.san)}</span>`;
  });
  html += '</span>';
  el.innerHTML = `
    <div class="bl-moves">${html}</div>
    <div class="bl-actions">
      <button class="btn btn-secondary" data-bl="prev" ${L.step === 0 ? 'disabled' : ''}aria-label="Previous move">${UI.prev}</button>
      <button class="btn btn-primary" data-bl="next" ${L.step >= L.moves.length ? 'disabled' : ''}>Next ${UI.next}</button>
      <button class="btn btn-secondary" data-bl="exit">${UI.close} Back to game</button>
    </div>`;
}
$('#rv-bestline').addEventListener('click', (e) => {
  if (!R) return;
  const st = e.target.closest('[data-step]');
  if (st) { lineStep(+st.dataset.step); return; }
  const b = e.target.closest('[data-bl]');
  if (!b || b.disabled) return;
  if (b.dataset.bl === 'show') showLine();
  if (b.dataset.bl === 'next') lineStep(R.line.step + 1);
  if (b.dataset.bl === 'prev') lineStep(R.line.step - 1);
  if (b.dataset.bl === 'exit') exitLine();
});

// ---------------- controls ----------------
function go(i) {
  if (!R) return;
  const n = Math.max(0, Math.min(R.fens.length - 1, i));
  R.animate = n === R.idx + 1;
  R.idx = n;
  R.line = null;
  if (R.tab === 'summary' && n > 0) setTab('coach');
  render();
}
$('#rv-first').addEventListener('click', () => go(0));
$('#rv-prev').addEventListener('click', () => R && go(R.idx - 1));
$('#rv-next').addEventListener('click', () => R && go(R.idx + 1));
$('#rv-last').addEventListener('click', () => R && go(R.fens.length - 1));
$('#rv-moves').addEventListener('click', (e) => { const mv = e.target.closest('[data-i]'); if (mv) go(+mv.dataset.i); });
$('#rv-graph').addEventListener('click', (e) => {
  if (!R) return;
  const w = e.currentTarget.clientWidth;
  go(Math.round((e.offsetX / w) * (R.fens.length - 1)));
});
$('#rv-flip').addEventListener('click', () => {
  if (!R) return;
  R.flipped = !R.flipped;
  board.setFlipped(R.flipped);
  render();
});
document.addEventListener('keydown', (e) => {
  if (!R || $('#review').hidden) return;
  if (!$('#puzzle').hidden && +$('#puzzle').style.zIndex > +$('#review').style.zIndex) return;
  if (R.line && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) { lineStep(R.line.step + (e.key === 'ArrowRight' ? 1 : -1)); return; }
  if (e.key === 'ArrowLeft') go(R.idx - 1);
  else if (e.key === 'ArrowRight') go(R.idx + 1);
});
window.addEventListener('resize', () => { if (R) { renderGraph(); } });

// Swipe on the board to step through moves.
let sx = null;
$('#review-board').addEventListener('pointerdown', (e) => { sx = e.clientX; });
$('#review-board').addEventListener('pointerup', (e) => {
  if (sx == null || !R) return;
  const dx = e.clientX - sx;
  sx = null;
  if (Math.abs(dx) > 40) { if (R.line) lineStep(R.line.step + (dx < 0 ? 1 : -1)); else go(R.idx + (dx < 0 ? 1 : -1)); }
});
