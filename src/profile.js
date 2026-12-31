// The weakness model: learns from every analysed game which kinds of mistakes you make,
// how often you find the tactics you get, and where (phase, openings, clock) you lose points.
import { db } from './db.js';
import { TAGS } from './coach.js';

const SEV = { inaccuracy: 0.5, mistake: 1, blunder: 1.6, miss: 1.3 };
export const MOTIF_LABEL = {
  mate: 'Checkmates', back_rank: 'Back-rank mates', hanging: 'Free material', fork: 'Forks',
  pin: 'Pins', skewer: 'Skewers', discovered: 'Discovered attacks', combination: 'Combinations', promotion: 'Promotions', smothered: 'Smothered mates',
};
const MOTIF_TAG = { mate: 'missed_mate', back_rank: 'missed_mate', smothered: 'missed_mate', hanging: 'missed_material', fork: 'missed_fork', pin: 'missed_pin', skewer: 'missed_pin', discovered: 'missed_discovered', combination: 'missed_tactic', promotion: 'promotion' };

export async function computeProfile() {
  const [games, analyses, moments] = await Promise.all([db.all('games'), db.all('analyses'), db.all('moments')]);
  const aById = new Map(analyses.map((a) => [a.gameId, a]));
  const done = games.filter((g) => aById.has(g.id)).sort((a, b) => b.date - a.date);
  const rank = new Map(done.map((g, i) => [g.id, i]));
  const weight = (gameId) => { const r = rank.get(gameId); return r == null ? 0 : Math.pow(0.5, r / 15); };
  const totalW = done.reduce((s, g) => s + weight(g.id), 0) || 1;

  // ---- error tags ----
  const tagScore = {}, tagCount = {}, tagExamples = {};
  let errors = 0, ttErrors = 0;
  for (const m of moments) {
    if (m.kind !== 'error' || !rank.has(m.gameId)) continue;
    errors++;
    if (m.tags.includes('time_trouble')) ttErrors++;
    const w = weight(m.gameId) * (SEV[m.cls] || 1);
    for (const t of m.tags) {
      tagScore[t] = (tagScore[t] || 0) + w;
      tagCount[t] = (tagCount[t] || 0) + 1;
      (tagExamples[t] ||= []).push(m);
    }
  }
  // ---- tactical chances: how often do you find them? ----
  const chances = {};
  for (const m of moments) {
    if (!m.chanceMotif || !rank.has(m.gameId)) continue;
    const k = m.chanceMotif;
    const c = (chances[k] ||= { motif: k, label: MOTIF_LABEL[k] || k, seen: 0, found: 0, w: 0, wFound: 0 });
    const w = weight(m.gameId);
    c.seen++; c.w += w;
    if (m.found) { c.found++; c.wFound += w; }
  }
  for (const c of Object.values(chances)) c.rate = c.w ? c.wFound / c.w : 0;

  const weaknesses = Object.keys(tagScore)
    .filter((t) => TAGS[t])
    .map((t) => ({
      tag: t, ...TAGS[t], count: tagCount[t],
      perGame: tagScore[t] / totalW,
      examples: tagExamples[t].sort((a, b) => b.date - a.date).slice(0, 6),
    }))
    .sort((a, b) => b.perGame - a.perGame);

  // ---- accuracy by phase and over time ----
  const phaseAcc = { opening: [], middlegame: [], endgame: [] };
  const trend = [];
  const openings = {};
  const clsTotals = {};
  for (const g of done) {
    const a = aById.get(g.id);
    const me = g.userColor;
    if (!me) continue;
    a.moveAcc?.forEach((acc, i) => {
      const isMine = (i % 2 === 0) === (startTurn(g) === me);
      if (!isMine || a.cls[i] === 'book') return;
      phaseAcc[a.phases?.[i] || 'middlegame'].push(acc);
    });
    for (const [k, v] of Object.entries(a.counts?.[me] || {})) clsTotals[k] = (clsTotals[k] || 0) + v;
    trend.push({ date: g.date, acc: a.acc?.[me], id: g.id });
    const name = (a.opening || g.openingHeader || 'Unknown').split(':')[0];
    const o = (openings[name + '|' + me] ||= { name, color: me, games: 0, points: 0, acc: [] });
    o.games++;
    o.points += scoreFor(g.result, me);
    if (a.acc?.[me] != null) o.acc.push(a.acc[me]);
  }
  const avg = (xs) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : null);

  // ---- training themes, weighted by weakness ----
  const themeWeight = {};
  for (const w of weaknesses) if (w.theme) themeWeight[w.theme] = (themeWeight[w.theme] || 0) + w.perGame;
  for (const c of Object.values(chances)) {
    if (c.seen < 2) continue;
    const t = TAGS[MOTIF_TAG[c.motif]]?.theme;
    if (t) themeWeight[t] = (themeWeight[t] || 0) + (1 - c.rate) * 0.5;
  }

  return {
    games: games.length, analysed: done.length, pending: games.filter((g) => !aById.has(g.id) && g.userColor).length,
    weaknesses, chances: Object.values(chances).sort((a, b) => b.seen - a.seen),
    phaseAcc: Object.fromEntries(Object.entries(phaseAcc).map(([k, v]) => [k, avg(v)])),
    trend: trend.reverse(),
    openings: Object.values(openings).map((o) => ({ ...o, acc: avg(o.acc), score: o.points / o.games })).sort((a, b) => b.games - a.games),
    clsTotals, errors, timeTroubleShare: errors ? ttErrors / errors : 0,
    themeWeight,
    avgAcc: avg(trend.map((t) => t.acc).filter((x) => x != null)),
  };
}

function startTurn(g) { return g.startFen ? g.startFen.split(' ')[1] : 'w'; }
export function scoreFor(result, color) {
  if (result === '1-0') return color === 'w' ? 1 : 0;
  if (result === '0-1') return color === 'b' ? 1 : 0;
  if (result === '1/2-1/2' || result === '½-½') return 0.5;
  return 0;
}
