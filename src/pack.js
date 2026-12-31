// The puzzle stock: the bundled Lichess pack (public/puzzles/pack.json, loaded on first use)
// plus rows fetched online. A row becomes a puzzle record only when it is served.
import { db, settings, kv } from './db.js';
import { computeProfile } from './profile.js';
import { TAGS } from './coach.js';
import * as L from './logic.js';

const STOCK_KEY = 'stock';
const STOCK_MAX = 3000;

let packP = null;
function loadPack() {
  return (packP ||= (async () => {
    try {
      const r = await fetch('puzzles/pack.json');
      if (!r.ok) throw new Error(r.status);
      const pack = await r.json();
      return pack.rows.map((row) => L.decodeRow(row, pack.openings));
    } catch { packP = null; return []; } // no pack in this build: the app carries on without it
  })());
}

const onlineRows = () => kv.get(STOCK_KEY, []);

// All stock rows, and the same grouped by theme.
let index = null;
export async function loadStock() {
  const bundled = await loadPack();
  const extra = onlineRows();
  const stamp = `${extra.length} ${extra[extra.length - 1]?.[0]}`;
  if (index?.bundled === bundled && index.stamp === stamp) return index;
  const rows = bundled.concat(extra.map((r) => L.decodeRow(r)));
  const byTheme = {};
  for (const r of rows) for (const t of r.themes) (byTheme[t] ||= []).push(r);
  return (index = { bundled, stamp, extra: extra.length, rows, byTheme });
}

// What is known about you: needs, focus, and how to rank rows for each theme.
export async function context(profile) {
  const [prof, attempts, games, moments, analyses] = await Promise.all([
    profile || computeProfile(), db.all('attempts'), db.all('games'), db.all('moments'), db.all('analyses'),
  ]);
  const needs = L.themeNeeds(prof.themeWeight, attempts);
  const start = L.startLevel(games);
  const levels = settings.get().themeLevel;
  // Phase and opening of the mistakes behind each theme.
  const opening = new Map(analyses.map((a) => [a.gameId, L.openingKey(a.opening)]));
  const seen = {};
  for (const m of moments) {
    for (const t of new Set((m.tags || []).map((tag) => TAGS[tag]?.theme).filter(Boolean))) {
      const s = (seen[t] ||= { phases: {}, openings: new Set() });
      s.phases[m.phase] = (s.phases[m.phase] || 0) + 1;
      if (opening.get(m.gameId)) s.openings.add(opening.get(m.gameId));
    }
  }
  const prefs = (theme) => {
    const s = seen[theme];
    const phase = s ? Object.entries(s.phases).sort((a, b) => b[1] - a[1])[0][0] : null;
    return { level: L.levelOf(levels, theme, start), phase: L.PHASES.indexOf(phase), openings: s?.openings };
  };
  return { profile: prof, attempts, games, needs, focus: L.focusOf(needs, prof.analysed), prefs, level: (t) => L.levelOf(levels, t, start), start };
}

const servedIds = async () => new Set((await db.all('puzzles')).filter((p) => p.source === 'lichess').map((p) => p.id));

export async function stockInfo() {
  const [stock, served] = await Promise.all([loadStock(), servedIds()]);
  return { bundled: stock.bundled.length, online: stock.extra, unseen: stock.rows.filter((r) => !served.has(`li:${r.id}`)).length };
}

export async function needsTopUp(profile) {
  const [ctx, stock, served] = await Promise.all([context(profile), loadStock(), servedIds()]);
  const themes = ctx.focus.length ? ctx.focus : L.BASIC_THEMES;
  const fit = new Set();
  for (const t of themes) {
    for (const r of stock.byTheme[t] || []) if (!served.has(`li:${r.id}`) && Math.abs(r.rating - ctx.level(t)) <= 200) fit.add(r.id);
  }
  return fit.size < 15;
}

// Only ever runs when the user asks. Sends a theme name and a difficulty word, nothing about you.
export async function topUp({ themes = [], count = 30, onProgress } = {}) {
  try {
    const [ctx, stock] = await Promise.all([context(), loadStock()]);
    const wanted = themes.filter((t) => L.PACK_THEMES.includes(t));
    const list = wanted.length ? wanted : ctx.focus.length ? ctx.focus : L.BASIC_THEMES;
    const res = await L.fetchBatches({
      themes: list, count, level: ctx.level, onProgress,
      fetch: (url, opts) => fetch(url, opts), known: new Set(stock.rows.map((r) => r.id)),
    });
    if (res.rows.length) kv.set(STOCK_KEY, onlineRows().concat(res.rows).slice(-STOCK_MAX));
    return { added: res.rows.length, offline: res.offline, error: res.error };
  } catch (e) { return { added: 0, offline: false, error: e.message }; }
}
