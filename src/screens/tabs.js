// The four main tabs: Home, Review (game list), Train, Insights.
import { db, settings } from '../db.js';
import { syncAccounts, splitPgn, parsePgn, saveGames } from '../importer.js';
import { enqueue, enqueuePending, onQueue, state as qstate, stopQueue, rebuildMoments } from '../analyzer.js';
import { computeProfile, scoreFor } from '../profile.js';
import { dailyPlan, trainingSet, mistakeSet, themeStats, activity, THEMES } from '../puzzles.js';
import { localDate } from '../logic.js';
import { stockInfo, topUp } from '../pack.js';
import { TAGS, THINKING_STEPS } from '../coach.js';
import { CLASSES, classIcon, UI } from '../icons.js';
import { $, $$, esc, toast, openModal, closeModal, miniBoard, fmtDate, accColor, onData, dataChanged, overlayOpen } from '../ui.js';
import { gameRating } from '../rating.js';
import { openReview } from './review.js';
import { openPuzzleSession } from './puzzle.js';

let profileCache = null;
async function profile(force = false) {
  if (!profileCache || force) profileCache = await computeProfile();
  return profileCache;
}
onData(() => { profileCache = null; });

const resultFor = (g) => {
  if (!g.userColor) return { cls: 'unk', t: '?' };
  const s = scoreFor(g.result, g.userColor);
  if (g.result === '*') return { cls: 'unk', t: '·' };
  return s === 1 ? { cls: 'win', t: 'W' } : s === 0 ? { cls: 'loss', t: 'L' } : { cls: 'draw', t: '½' };
};

function gameRow(g, a) {
  const r = resultFor(g);
  const me = g.userColor;
  const oppName = me === 'b' ? g.white : me === 'w' ? g.black : `${g.white} vs ${g.black}`;
  const oppElo = me === 'b' ? g.whiteElo : me === 'w' ? g.blackElo : null;
  const acc = a && me ? a.acc[me] : null;
  const cnt = a && me ? a.counts[me] : null;
  const isCur = qstate.current?.id === g.id;
  let side = '';
  if (acc != null) {
    side = `<span class="acc-pill" style="color:${accColor(acc)}">${acc.toFixed(1)}</span>
      <span class="like">Played like ${gameRating(acc)}</span>
      <span class="cls-mini">${['brilliant', 'great', 'mistake', 'blunder'].filter((c) => cnt?.[c]).map((c) => `<span style="color:${CLASSES[c].color}">${classIcon(c)}${cnt[c]}</span>`).join('')}</span>`;
  } else if (isCur) side = `<span class="pending"><span class="spin"></span> ${Math.round(qstate.progress * 100)}%</span>`;
  else if (!me) side = '<span class="pending">Which side?</span>';
  else side = `<span class="pending">${qstate.queue.includes(g.id) ? 'Queued' : 'Not analysed'}</span>`;
  return `<div class="grow" data-game="${esc(g.id)}" role="button" tabindex="0">
    <div class="res ${r.cls}">${r.t}</div>
    <div class="g-main"><div class="g-opp">${me ? 'vs ' : ''}${esc(oppName)}${oppElo ? ` <span class="elo">(${oppElo})</span>` : ''}</div>
      <div class="g-meta">${esc(g.timeClass || '')} · ${fmtDate(g.date)} · ${esc((a?.opening || g.openingHeader || '').split(':')[0] || `${Math.ceil(g.sans.length / 2)} moves`)}</div></div>
    <div class="g-side">${side}</div>
  </div>`;
}

async function onGameClick(id) {
  const g = await db.get('games', id);
  if (!g) return;
  if (!g.userColor) { askSide(g); return; }
  openReview(id);
}

function askSide(g) {
  const m = openModal(`
    <div class="modal-head"><h2>Which side were you?</h2></div>
    <div class="modal-body">
      <p>${esc(g.white)} (White) vs ${esc(g.black)} (Black). The coach only learns from your own moves.</p>
      <div class="btn-row">
        <button class="btn btn-secondary" data-side="w">White</button>
        <button class="btn btn-secondary" data-side="b">Black</button>
      </div>
      <button class="btn btn-ghost" data-side="none">Neither — just review it</button>
      <button class="btn btn-ghost" data-del style="color:var(--red-text)">Delete this game</button>
    </div>`);
  m.onclick = async (e) => {
    if (e.target.closest('[data-del]')) {
      await db.del('games', g.id); await db.del('analyses', g.id);
      closeModal(); dataChanged('games'); return;
    }
    const b = e.target.closest('[data-side]');
    if (!b) return;
    closeModal();
    if (b.dataset.side !== 'none') {
      g.userColor = b.dataset.side;
      await db.put('games', g);
      await rebuildMoments(g);
      dataChanged('games');
    }
    openReview(g.id);
  };
}

// ======================= TODAY'S SET =======================
// Both Home and Train ask for the plan; share one request so it is only built once.
let planPromise = null;
function todayPlan() {
  planPromise ||= profile().then((p) => dailyPlan(p)).finally(() => { planPromise = null; });
  return planPromise;
}

const listWords = (xs) => (xs.length > 1 ? `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}` : xs[0] || '');
const themeName = (t) => THEMES[t]?.label || t;

function mixLines(plan) {
  const { mistake = 0, weakness = 0, missed = 0 } = plan.mix || {};
  const focus = (plan.focus || []).map((t) => (t === 'defend' ? 'staying safe' : themeName(t).toLowerCase().replace(' & ', ' and ')));
  return [
    [mistake, 'from your own mistakes'],
    [weakness, focus.length ? `on ${focus.length > 1 ? listWords(focus) : focus[0]}` : 'on a mix of basic patterns'],
    [missed, 'you missed before'],
  ].filter(([n]) => n > 0);
}

function todayCard(plan) {
  if (!plan) return '<section class="card today"><h2>Today\'s ten</h2><p class="sub">Today\'s puzzles could not be loaded.</p></section>';
  const total = plan.items.length;
  if (!total) {
    return `<section class="card today"><h2>Today's ten</h2>
      <p class="sub">No puzzles are ready yet. Analyse a few games, or get more puzzles from the Train tab.</p></section>`;
  }
  const done = plan.items.filter((i) => i.result).length;
  const complete = plan.complete || done >= total;
  return `<section class="card today">
    <h2>Today's ten</h2>
    <ul class="mix">${mixLines(plan).map(([n, t]) => `<li><b>${n}</b> ${esc(t)}</li>`).join('')}</ul>
    <div class="today-progress"><div class="progress" role="progressbar" aria-label="Puzzles done today" aria-valuemin="0" aria-valuemax="${total}" aria-valuenow="${done}"><div style="width:${(done / total) * 100}%"></div></div><span>${done} of ${total}</span></div>
    ${complete
      ? `<p class="today-done">${UI.check} Done for today</p><button class="btn btn-secondary btn-block" data-train>Train more</button>`
      : `<button class="btn btn-primary btn-block" data-daily>${done ? 'Continue' : 'Start training'}</button>`}
  </section>`;
}

async function safely(fn, fallback = null) {
  try { return await fn(); } catch (e) { console.error(e); return fallback; }
}

// ======================= HOME =======================
async function renderHome() {
  const el = $('#tab-home');
  const s = settings.get();
  const p = await profile();
  const [games, analyses, plan] = await Promise.all([db.all('games'), db.all('analyses'), safely(todayPlan)]);
  const aBy = new Map(analyses.map((a) => [a.gameId, a]));
  const recent = games.sort((a, b) => b.date - a.date).slice(0, 3);
  const linked = s.chesscom || s.lichess;
  const top = p.weaknesses[0];

  const connect = `
    <section class="card">
      <h2>Connect your games</h2>
      <p class="sub">Type your username and the app downloads your recent games, analyses them on this phone with Stockfish, and learns what to train. Nothing is uploaded.</p>
      <div class="stack">
        <label class="field">chess.com username<input id="h-cc" autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="e.g. magnus"></label>
        <label class="field">lichess username (optional)<input id="h-li" autocomplete="off" autocapitalize="none" spellcheck="false"></label>
        <button class="btn btn-primary" id="h-connect">Import my games</button>
        <button class="btn btn-ghost" data-pgn>Or paste a PGN</button>
      </div>
    </section>`;

  const habit = `
    <section class="card">
      <h2>One habit to work on now</h2>
      ${top ? `<p class="habit-name">${esc(top.label)}</p>
        <p class="habit-q">Ask: “${esc(top.question)}”</p>
        <p class="habit-text">${esc(top.habit)}</p>
        ${top.theme && THEMES[top.theme] ? `<button class="btn btn-secondary btn-block" data-theme="${esc(top.theme)}">Train this</button>` : ''}`
      : '<p class="sub">After a few analysed games, the habit that costs you most shows up here.</p>'}
    </section>`;

  const gamesCard = linked || games.length ? `
    <section class="card">
      <div class="row-between"><h2>Last games</h2>${linked ? `<button class="btn btn-secondary btn-sm" id="h-sync">${UI.sync} Sync</button>` : ''}</div>
      <p class="sub" id="h-sync-status">${p.games} games, ${p.analysed} analysed</p>
      <div id="h-queue"></div>
      <div class="glist">${recent.map((g) => gameRow(g, aBy.get(g.id))).join('') || '<div class="empty">No games yet. Tap Sync.</div>'}</div>
      <div class="btn-row"><button class="btn btn-ghost" data-tab-go="games">All games</button><button class="btn btn-ghost" data-pgn>Paste PGN</button></div>
    </section>` : '';

  el.innerHTML = `
    ${linked ? '' : connect}
    ${todayCard(plan)}
    ${habit}
    ${gamesCard}
    <div class="more-link"><button class="btn btn-ghost btn-block" data-tab-go="insights">All insights</button></div>`;
  renderQueue();
}
const barColor = (f) => (f > 0.66 ? '#ff6a57' : f > 0.33 ? '#ffa459' : '#f7c631');

function renderQueue() {
  const el = $('#h-queue');
  if (!el) return;
  if (!qstate.running || !qstate.current) { el.innerHTML = ''; return; }
  const g = qstate.current;
  el.innerHTML = `<div class="analysing"><div class="row-between">
    <span><span class="spin"></span> Analysing ${esc(g.white)} vs ${esc(g.black)}</span><span>${qstate.queue.length} waiting</span></div>
    <div class="progress"><div style="width:${Math.round(qstate.progress * 100)}%"></div></div></div>`;
}

// Fetch new games whenever the app is opened or returned to, so a late game never needs a manual sync.
let syncing = false, lastTry = 0, shownDay = localDate();
export async function autoSync() {
  if (localDate() !== shownDay) { shownDay = localDate(); dataChanged('day'); } // a new day, a new set of ten
  const s = settings.get();
  if (syncing || !(s.chesscom || s.lichess) || Date.now() - lastTry < 3 * 60000) return;
  syncing = true; lastTry = Date.now();
  try {
    const r = await syncAccounts();
    if (r.errors.length) console.warn('sync', r.errors);
    if (r.added) {
      toast(`${r.added} new game${r.added === 1 ? '' : 's'} imported`, 3500);
      dataChanged('games');
      if (settings.get().autoAnalyze) enqueuePending();
    }
  } catch (e) { console.warn('sync failed', e); } finally { syncing = false; }
}

async function doSync() {
  if (syncing) { toast('Already checking for new games'); return; }
  syncing = true; lastTry = Date.now();
  const st = $('#h-sync-status');
  const btn = $('#h-sync') || $('#h-connect');
  if (btn) btn.disabled = true;
  try {
    const r = await syncAccounts((m) => { if (st) st.textContent = m; });
    toast(r.errors.length ? r.errors.join(' · ') : `${r.added} new game${r.added === 1 ? '' : 's'} imported`, 3500);
    dataChanged('games');
    if (settings.get().autoAnalyze) enqueuePending();
  } catch (e) {
    toast(`Import failed: ${e.message}`, 4000);
  } finally { syncing = false; if (btn) btn.disabled = false; }
}

function pastePgn() {
  const m = openModal(`
    <div class="modal-head"><h2>Paste PGN</h2><button class="icon-btn" data-x aria-label="Close">${UI.close}</button></div>
    <div class="modal-body">
      <p>Paste one or more games. You can copy a PGN from chess.com (Share, then PGN), lichess or any chess app.</p>
      <label class="field">PGN<textarea id="pgn-text" spellcheck="false" placeholder='[Event "..."]&#10;1. e4 e5 2. Nf3 ...'></textarea></label>
      <label class="field">I played
        <div class="seg" id="pgn-side"><button data-v="auto" class="on">Auto</button><button data-v="w">White</button><button data-v="b">Black</button></div>
      </label>
      <button class="btn btn-primary" id="pgn-go">Import & analyse</button>
    </div>`);
  let side = 'auto';
  m.onclick = async (e) => {
    if (e.target.closest('[data-x]')) { closeModal(); return; }
    const sb = e.target.closest('#pgn-side button');
    if (sb) { side = sb.dataset.v; $$('#pgn-side button').forEach((b) => b.classList.toggle('on', b === sb)); return; }
    if (e.target.closest('#pgn-go')) {
      const parts = splitPgn($('#pgn-text').value);
      const games = [];
      const errs = [];
      for (const part of parts) {
        try { games.push(parsePgn(part, { userColor: side === 'auto' ? null : side })); } catch (err) { errs.push(err.message); }
      }
      if (!games.length) { toast(errs[0] ? `Could not read PGN: ${errs[0]}` : 'Nothing to import'); return; }
      const added = await saveGames(games);
      closeModal();
      dataChanged('games');
      toast(`${added} game${added === 1 ? '' : 's'} imported${errs.length ? `, ${errs.length} skipped` : ''}`);
      const ids = games.filter((g) => g.userColor).map((g) => g.id);
      if (ids.length) enqueue(ids, { front: true });
      if (games.length === 1) onGameClick(games[0].id);
    }
  };
}

// ======================= GAMES =======================
let gameFilter = 'all';
async function renderGames() {
  const el = $('#tab-games');
  const [games, analyses] = await Promise.all([db.all('games'), db.all('analyses')]);
  const aBy = new Map(analyses.map((a) => [a.gameId, a]));
  games.sort((a, b) => b.date - a.date);
  const list = games.filter((g) => gameFilter === 'all' || (gameFilter === 'done' ? aBy.has(g.id) : !aBy.has(g.id)));
  const waiting = games.filter((g) => !aBy.has(g.id) && g.userColor).length;
  el.innerHTML = `
    <div class="card">
      <div class="row-between"><h2>Game review</h2><div class="btn-row" style="flex:none"><button class="btn btn-secondary btn-sm" data-pgn>Paste PGN</button>${settings.get().chesscom || settings.get().lichess ? '<button class="btn btn-secondary btn-sm" id="g-sync">${UI.sync} Sync</button>' : ''}</div></div>
      <p class="sub">Tap a game to review it. Analysis runs on this phone with Stockfish 19 — ${waiting ? `${waiting} game${waiting === 1 ? '' : 's'} waiting.` : 'all caught up.'}</p>
      <div class="row-between" style="margin-bottom:8px">
        <div class="chips">${[['all', 'All'], ['done', 'Analysed'], ['todo', 'Waiting']].map(([k, l]) => `<button class="chip ${gameFilter === k ? 'on' : ''}" data-gf="${k}" aria-pressed="${gameFilter === k}">${l}</button>`).join('')}</div>
        ${qstate.running ? '<button class="btn btn-ghost btn-sm" id="g-stop">Pause</button>' : waiting ? '<button class="btn btn-ghost btn-sm" id="g-start">Analyse all</button>' : ''}
      </div>
      <div class="glist">${list.map((g) => gameRow(g, aBy.get(g.id))).join('') || '<div class="empty">No games here yet.</div>'}</div>
    </div>`;
}

// ======================= TRAIN =======================
const STATE_WORD = { new: 'New', weak: 'Needs work', improving: 'Improving', strong: 'Strong' };

function activityCard(days) {
  if (!days?.length) return '';
  const solved = days.reduce((n, d) => n + d.solved, 0);
  const count = days.reduce((n, d) => n + d.count, 0);
  const active = days.filter((d) => d.count).length;
  const lead = (new Date(`${days[0].date}T12:00:00`).getDay() + 6) % 7; // Monday is the top row
  const level = (n) => (!n ? 0 : n < 4 ? 1 : n < 10 ? 2 : 3);
  return `<section class="card">
    <h2>Last 12 weeks</h2>
    <p class="sub">${count ? `${count} puzzle${count === 1 ? '' : 's'} on ${active} day${active === 1 ? '' : 's'}, ${solved} solved.` : 'No puzzles yet. Each day you train is filled in here.'}</p>
    <div class="activity" aria-hidden="true">
      <div class="act-days"><span>Mon</span><span></span><span>Wed</span><span></span><span>Fri</span><span></span><span>Sun</span></div>
      <div class="act-grid">${'<i class="blank"></i>'.repeat(lead)}${days.map((d) => `<i class="l${level(d.count)}" title="${esc(d.date)}: ${d.count} puzzles, ${d.solved} solved"></i>`).join('')}</div>
    </div>
  </section>`;
}

let getting = null; // progress and outcome of "Get more puzzles"; survives re-renders

function getMoreHtml(info) {
  const busy = getting?.busy;
  return `<div class="row-between">
      <div><h2>Get more puzzles</h2><p class="sub">Optional. ${info ? `${info.unseen.toLocaleString()} new puzzles are already on this phone. ` : ''}This fetches extra ones from Lichess.</p></div>
      <button class="btn btn-secondary btn-sm" data-more ${busy ? 'disabled' : ''}>${busy ? '<span class="spin"></span> Getting' : 'Get more'}</button>
    </div>
    ${busy ? `<div class="progress" role="progressbar" aria-label="Getting puzzles"><div style="width:${Math.round(getting.frac * 100)}%"></div></div>` : ''}
    <p class="more-msg ${getting?.error ? 'bad' : ''}" role="status">${esc(getting?.message || '')}</p>`;
}

async function renderGetMore() {
  const el = $('#tr-more');
  if (!el) return;
  const info = await safely(stockInfo);
  el.innerHTML = getMoreHtml(info);
}

async function getMore() {
  if (getting?.busy) return;
  getting = { busy: true, frac: 0.05, message: '' };
  renderGetMore();
  const onProgress = (x) => {
    const done = x?.total ? x.done / x.total : 0;
    getting.frac = Math.max(0.05, Math.min(1, done || 0));
    const bar = $('#tr-more .progress > div');
    if (bar) bar.style.width = `${Math.round(getting.frac * 100)}%`;
  };
  const r = await safely(() => topUp({ count: 30, onProgress }), { added: 0, error: 'failed' });
  const got = r.added ? `Added ${r.added} puzzle${r.added === 1 ? '' : 's'}.` : '';
  const problem = r.offline ? 'You seem to be offline. Connect to the internet and try again.'
    : r.error ? 'Could not get puzzles just now. Try again later.' : '';
  getting = { busy: false, error: !!problem, message: [got, problem].filter(Boolean).join(' ') || 'Nothing new to add right now.' };
  if (r.added) dataChanged('puzzles');
  if (currentTab === 'puzzles') renderGetMore();
}

async function renderPuzzles() {
  const el = $('#tab-puzzles');
  const p = await profile();
  const [plan, stats, mistakes, days, info] = await Promise.all([
    safely(todayPlan),
    safely(() => themeStats(p), []),
    safely(() => mistakeSet({ size: 10 }), []),
    safely(() => activity(84), []),
    safely(stockInfo),
  ]);
  el.innerHTML = `
    <h1 class="page-title">Train</h1>
    ${todayCard(plan)}
    <section>
      <h2 class="section-title">Your patterns, weakest first</h2>
      <div class="tiles">${stats.map((t) => {
        const pct = t.solveRate == null ? null : Math.round(t.solveRate * 100);
        return `<button class="tile ${esc(t.state)}" data-theme="${esc(t.theme)}">
          <span class="tile-name">${esc(t.label)}</span>
          <span class="tile-state">${STATE_WORD[t.state] || ''}</span>
          <span class="bar" aria-hidden="true"><span style="width:${pct ?? 0}%"></span></span>
          <span class="tile-n">${pct == null ? '' : `<span class="sr-only">${pct}% solved, </span>`}${t.available} ready</span>
        </button>`;
      }).join('')}</div>
    </section>
    <section class="card">
      <h2>Your mistakes</h2>
      <p class="sub">Practice positions from your games.</p>
      ${mistakes.length ? '<button class="btn btn-secondary btn-block" data-mistakes>Practise your mistakes</button>' : '<p class="muted small">None yet. They appear after your games are analysed.</p>'}
    </section>
    ${activityCard(days)}
    <section class="card" id="tr-more">${getMoreHtml(info)}</section>`;
}

let starting = false;
async function begin(build) {
  if (starting || overlayOpen('puzzle')) return;
  starting = true;
  try { await build(); }
  catch (e) { console.error(e); toast('Could not start training'); }
  finally { starting = false; }
}

function startSet(load, emptyMessage) {
  return begin(async () => {
    const set = await load();
    if (!set.length) { toast(emptyMessage, 3500); return; }
    openPuzzleSession(set, { again: load });
  });
}
const startTraining = (theme = null) => startSet(
  async () => trainingSet(await profile(true), { theme, size: 10 }),
  theme ? `No ${themeName(theme).toLowerCase()} puzzles ready. Try "Get more puzzles" on the Train tab.` : 'No puzzles ready yet. Try "Get more puzzles" on the Train tab.',
);
const startMistakes = () => startSet(() => mistakeSet({ size: 10 }), 'No practice positions yet');
const startDaily = () => begin(async () => {
  const plan = await todayPlan();
  if (!plan.items.length) { toast('No puzzles ready yet'); return; }
  openPuzzleSession(plan.items.map((i) => i.puzzle), {
    results: plan.items.map((i) => i.result),
    again: async () => trainingSet(await profile(true), { size: 10 }),
  });
});

// ======================= INSIGHTS =======================
async function renderInsights() {
  const el = $('#tab-insights');
  const p = await profile(true);
  if (!p.analysed) {
    el.innerHTML = `<h1 class="page-title">Insights</h1><div class="card"><div class="empty">Analyse a few of your games and this page will show your accuracy, which tactics you find, where you lose points, and the habits to fix first.</div></div>
      ${routineCard()}`;
    return;
  }
  const maxW = Math.max(0.01, ...p.weaknesses.map((w) => w.perGame));
  const flippedFor = (m) => m.color === 'b';
  el.innerHTML = `
    <h1 class="page-title">Insights</h1>
    <div class="card">
      <div class="stats">
        <div class="stat"><b style="color:${accColor(p.avgAcc)}">${p.avgAcc != null ? p.avgAcc.toFixed(1) : '–'}</b><span>Avg accuracy</span></div>
        <div class="stat"><b>${p.analysed}</b><span>Games analysed</span></div>
        <div class="stat"><b>${(p.errors / p.analysed).toFixed(1)}</b><span>Mistakes / game</span></div>
      </div>
      <h3 class="first">Accuracy over time</h3>
      ${trendChart(p.trend, el.clientWidth)}
      <h3>Accuracy by phase</h3>
      ${['opening', 'middlegame', 'endgame'].map((ph) => { const v = p.phaseAcc[ph]; return `<div class="phase-row"><span>${ph[0].toUpperCase() + ph.slice(1)}</span><div class="bar" style="margin:0"><div style="width:${v ?? 0}%;background:${accColor(v)}"></div></div><span class="v">${v != null ? v.toFixed(0) : '–'}</span></div>`; }).join('')}
      ${p.timeTroubleShare >= 0.15 ? `<p class="sub" style="margin-top:10px">${Math.round(p.timeTroubleShare * 100)}% of your mistakes happen when you're low on time.</p>` : ''}
    </div>

    <div class="card">
      <h2>Your weaknesses</h2>
      <p class="sub">What costs you the most, weighted towards your recent games. Tap one for the habit that fixes it and real examples from your games.</p>
      ${p.weaknesses.map((w, i) => `
        <div class="wk" data-wk="${esc(w.tag)}">
          <div class="wk-head" role="button" tabindex="0" aria-expanded="${i === 0}"><span class="wk-name">${esc(w.label)}</span><span class="wk-meta">${w.count}× · ${(w.perGame).toFixed(2)}/game</span></div>
          <div class="bar"><div style="width:${Math.round((w.perGame / maxW) * 100)}%;background:${barColor(w.perGame / maxW)}"></div></div>
          <div class="wk-body" ${i === 0 ? '' : 'hidden'}>
            <div class="habit"><span class="q">Ask: “${esc(w.question)}”</span><br>${esc(w.habit)}</div>
            <div class="examples">${w.examples.map((m) => `<div class="mini" role="button" tabindex="0" data-moment="${esc(m.gameId)}|${m.ply}">${miniBoard(m.fen, flippedFor(m))}<div class="cap">${esc(m.playedSan)} · ${CLASSES[m.cls]?.label || ''}</div></div>`).join('')}</div>
            ${w.theme && THEMES[w.theme] ? `<button class="btn btn-secondary btn-sm" data-theme="${w.theme}">Train: ${esc(THEMES[w.theme].label)}</button>` : ''}
          </div>
        </div>`).join('') || '<div class="empty">No mistakes recorded yet. Nice!</div>'}
    </div>

    ${p.chances.length ? `<div class="card">
      <h2>Tactics you get vs. tactics you find</h2>
      <p class="sub">Times you had a clear winning tactic, and how often you found it.</p>
      <table class="tbl"><tr><th>Pattern</th><th class="r">Chances</th><th class="r">Found</th></tr>
      ${p.chances.map((c) => `<tr><td>${esc(c.label)}</td><td class="r">${c.seen}</td><td class="r" style="color:${accColor(c.rate * 100)};font-weight:800">${Math.round(c.rate * 100)}%</td></tr>`).join('')}</table>
    </div>` : ''}

    ${p.openings.length ? `<div class="card">
      <h2>Openings</h2>
      <table class="tbl"><tr><th>Opening</th><th class="r">Games</th><th class="r">Score</th><th class="r">Acc.</th></tr>
      ${p.openings.slice(0, 10).map((o) => `<tr><td><span class="dot" style="background:${o.color === 'w' ? '#fff' : '#1f1e1b'};border:1px solid #666"></span>${esc(o.name)}</td><td class="r">${o.games}</td><td class="r">${Math.round(o.score * 100)}%</td><td class="r">${o.acc != null ? o.acc.toFixed(0) : '–'}</td></tr>`).join('')}</table>
    </div>` : ''}

    <div class="card">
      <h2>Move quality (your moves)</h2>
      ${Object.keys(CLASSES).filter((c) => p.clsTotals[c]).map((c) => `<div class="cls-row" style="grid-template-columns:1fr 60px"><div class="lbl">${classIcon(c)}${CLASSES[c].label}</div><div class="cnt" style="color:${CLASSES[c].color}">${p.clsTotals[c]}</div></div>`).join('')}
    </div>
    ${routineCard()}`;
}

function routineCard() {
  return `<div class="card"><h2>The thinking routine</h2>
    <p class="sub">Use it on every serious move. The coach points out which step you skipped when you blunder.</p>
    <div class="steps">${THINKING_STEPS.map((s, i) => `<div class="step"><b>${i + 1}. ${s.title}</b>${s.text}</div>`).join('')}</div></div>`;
}

// Drawn at the width it is shown at, so dots stay round and labels stay readable.
function trendChart(trend, tabWidth) {
  const pts = trend.filter((t) => t.acc != null);
  if (pts.length < 2) return '<div class="empty">Needs at least two analysed games.</div>';
  const w = Math.max(240, Math.min(760, (tabWidth || window.innerWidth) - 28) - 34), h = 150;
  const left = 30, right = 8, top = 10, bottom = 10;
  const floor = Math.max(0, Math.min(40, Math.floor(Math.min(...pts.map((t) => t.acc)) / 10) * 10));
  const x = (i) => left + (i / (pts.length - 1)) * (w - left - right);
  const y = (a) => top + (1 - (Math.min(100, a) - floor) / (100 - floor)) * (h - top - bottom);
  const smooth = pts.map((_, i) => { const s = pts.slice(Math.max(0, i - 4), i + 1); return s.reduce((a, b) => a + b.acc, 0) / s.length; });
  const ticks = [floor, Math.round((floor + 100) / 2), 100];
  const label = `Accuracy over ${pts.length} games. Latest game ${Math.round(pts[pts.length - 1].acc)}, latest average ${Math.round(smooth[smooth.length - 1])}.`;
  return `<svg class="chart" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" role="img" aria-label="${esc(label)}">
    ${ticks.map((v) => `<line x1="${left}" x2="${w - right}" y1="${y(v)}" y2="${y(v)}" stroke="#4b4847" stroke-width="1"/><text x="${left - 6}" y="${y(v) + 4}" text-anchor="end" fill="#c3c2c1" font-size="12">${v}</text>`).join('')}
    ${pts.map((t, i) => `<circle cx="${x(i)}" cy="${y(t.acc)}" r="3.5" fill="${accColor(t.acc)}"/>`).join('')}
    <polyline fill="none" stroke="#81b64c" stroke-width="2.5" stroke-linejoin="round" points="${smooth.map((v, i) => `${x(i)},${y(v)}`).join(' ')}"/>
  </svg>
  <p class="muted small">Dots are single games. The line is the average of the last five.</p>`;
}

// ======================= wiring =======================
const RENDER = { home: renderHome, games: renderGames, puzzles: renderPuzzles, insights: renderInsights };
let currentTab = 'home';
const tabTrail = []; // tabs visited before this one, for the Back button
export function showTab(t, { back = false } = {}) {
  if (!back && t !== currentTab) tabTrail.push(currentTab);
  currentTab = t;
  $$('.tab').forEach((s) => s.classList.toggle('active', s.id === `tab-${t}`));
  $$('#tabbar button').forEach((b) => b.classList.toggle('on', b.dataset.tab === t));
  RENDER[t]();
  $$('#tabbar button').forEach((b) => (b.dataset.tab === t ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current')));
}
export const refresh = () => RENDER[currentTab]();
// Back button on a main tab: go to the previous tab (or Home). Returns false when already at the start.
export function tabBack() {
  const prev = tabTrail.pop() ?? (currentTab !== 'home' ? 'home' : null);
  if (!prev) return false;
  showTab(prev, { back: true });
  return true;
}

$('#tabbar').addEventListener('click', (e) => { const b = e.target.closest('[data-tab]'); if (b) showTab(b.dataset.tab); });
$('#main').addEventListener('click', async (e) => {
  const t = e.target;
  const row = t.closest('[data-game]');
  if (row) return onGameClick(row.dataset.game);
  if (t.closest('[data-tab-go]')) return showTab(t.closest('[data-tab-go]').dataset.tabGo);
  if (t.closest('[data-pgn]')) return pastePgn();
  if (t.closest('[data-daily]')) return startDaily();
  if (t.closest('[data-train]')) return startTraining();
  if (t.closest('[data-mistakes]')) return startMistakes();
  if (t.closest('[data-more]')) return getMore();
  if (t.closest('[data-theme]')) return startTraining(t.closest('[data-theme]').dataset.theme);
  if (t.closest('#h-sync') || t.closest('#g-sync')) return doSync();
  if (t.closest('#h-connect')) {
    const cc = $('#h-cc').value.trim(), li = $('#h-li').value.trim();
    if (!cc && !li) { toast('Enter a username first'); return; }
    settings.set({ chesscom: cc, lichess: li });
    await renderHome();
    return doSync();
  }
  if (t.closest('[data-gf]')) { gameFilter = t.closest('[data-gf]').dataset.gf; return renderGames(); }
  if (t.closest('#g-stop')) { stopQueue(); return renderGames(); }
  if (t.closest('#g-start')) { await enqueuePending(); return renderGames(); }
  const mom = t.closest('[data-moment]');
  if (mom) { const [gid, ply] = mom.dataset.moment.split('|'); return openReview(gid, { ply: +ply }); }
  const wk = t.closest('.wk-head');
  if (wk && wk.parentElement.dataset.wk) { const b = wk.parentElement.querySelector('.wk-body'); b.hidden = !b.hidden; wk.setAttribute('aria-expanded', !b.hidden); }
});

// Live updates while games are analysed.
let lastRender = 0;
onQueue((s) => {
  if (currentTab === 'home') renderQueue();
  const now = Date.now();
  const finished = s.lastDone && s.lastDone !== onQueue.lastSeen;
  if (finished) { onQueue.lastSeen = s.lastDone; dataChanged('analysis'); }
  if (finished || now - lastRender > 1500) {
    lastRender = now;
    if (currentTab === 'games' || (currentTab === 'home' && finished)) refresh();
  }
});
window.addEventListener('resize', () => { if (currentTab === 'insights') refresh(); });
onData(() => { if (document.getElementById('review').hidden && document.getElementById('puzzle').hidden) refresh(); });
