// Bring games in: chess.com and lichess public APIs (by username) or pasted PGN.
import { Chess } from './chess.js';
import { db, settings } from './db.js';

function parseTC(tc) {
  if (!tc || tc === '-' || tc.includes('/')) return { baseMs: null, incMs: 0 };
  const [b, i] = tc.split('+').map(Number);
  return { baseMs: (b || 0) * 1000, incMs: (i || 0) * 1000 };
}

function timeClass(baseMs, incMs) {
  if (!baseMs) return 'daily';
  const est = baseMs / 1000 + 40 * (incMs / 1000);
  if (est < 180) return 'bullet';
  if (est < 600) return 'blitz';
  if (est < 1800) return 'rapid';
  return 'classical';
}

function parseClock(comment) {
  const m = /\[%clk\s+(\d+):(\d+):(\d+(?:\.\d+)?)\]/.exec(comment || '');
  if (!m) return null;
  return Math.round((+m[1] * 3600 + +m[2] * 60 + +m[3]) * 1000);
}

function hashStr(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0).toString(36);
}

// Split a text blob into individual PGN games.
export function splitPgn(text) {
  const t = text.replace(/\r\n/g, '\n').trim();
  if (!t) return [];
  const parts = t.split(/\n\s*\n(?=\[Event )/);
  return parts.map((p) => p.trim()).filter(Boolean);
}

export function parsePgn(pgn, { source = 'pgn', id = null, url = null, userColor = null } = {}) {
  const c = new Chess();
  c.loadPgn(pgn, { strict: false });
  const h = c.getHeaders();
  if (h.Variant && !/standard/i.test(h.Variant)) throw new Error(`Variant "${h.Variant}" is not supported`);
  const verbose = c.history({ verbose: true });
  if (!verbose.length) throw new Error('This game has no moves');
  const comments = new Map();
  for (const { fen, comment } of c.getComments()) comments.set(fen, comment);
  const startFen = h.FEN && h.SetUp === '1' ? h.FEN : null;
  const clocks = verbose.map((m) => parseClock(comments.get(m.after)));
  const { baseMs, incMs } = parseTC(h.TimeControl);
  const dateStr = (h.UTCDate || h.Date || '').replace(/\./g, '-');
  const timeStr = h.UTCTime || h.StartTime || '00:00:00';
  let date = Date.parse(`${dateStr}T${timeStr}Z`);
  if (Number.isNaN(date)) date = Date.now();
  const s = settings.get();
  const names = [s.chesscom, s.lichess].filter(Boolean).map((x) => x.toLowerCase());
  let uc = userColor;
  if (!uc && names.length) {
    if (names.includes((h.White || '').toLowerCase())) uc = 'w';
    else if (names.includes((h.Black || '').toLowerCase())) uc = 'b';
  }
  const sans = verbose.map((m) => m.san);
  return {
    id: id || `${source}:${hashStr((h.White || '') + (h.Black || '') + (h.Date || '') + sans.join(''))}`,
    source, url: url || h.Link || h.Site || null,
    white: h.White || 'White', black: h.Black || 'Black',
    whiteElo: +h.WhiteElo || null, blackElo: +h.BlackElo || null,
    result: h.Result || '*', termination: h.Termination || '',
    date, baseMs, incMs, timeClass: timeClass(baseMs, incMs), timeControl: h.TimeControl || '',
    sans, startFen, clocks: clocks.some((x) => x != null) ? clocks : null,
    userColor: uc, eco: h.ECO || '', openingHeader: h.Opening || (h.ECOUrl ? decodeURIComponent(h.ECOUrl.split('/').pop()).replace(/-/g, ' ') : ''),
    pgn, status: 'new', imported: Date.now(),
  };
}

async function getJSON(url, headers = {}) {
  let r;
  try { r = await fetch(url, { headers, cache: 'no-cache' }); } catch (e) { throw new Error(`Couldn't reach the server (${e.message}) — check your connection and try again`); }
  if (!r.ok) throw Object.assign(new Error(r.status === 404 ? 'User not found' : `Server answered ${r.status}`), { status: r.status });
  return r.json();
}

// Which month files to download, newest first. chess.com's own list of months can be days old, so a
// new month may be missing from it. The months around "now" are therefore always asked for as well,
// with a day either side because chess.com's month may not turn at your midnight.
export function monthUrls(archives, username, months, now = Date.now()) {
  const base = `https://api.chess.com/pub/player/${encodeURIComponent(username)}/games/`;
  const near = [now - 86400000, now, now + 86400000].map((t) => {
    const d = new Date(t);
    return `${base}${d.getUTCFullYear()}/${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
  });
  const key = (u) => u.split('/').slice(-2).join('/');
  const listed = [...(archives || [])].sort((a, b) => key(a).localeCompare(key(b))).slice(-Math.max(1, months));
  return [...new Map([...listed, ...near].map((u) => [key(u), u]))].sort((a, b) => b[0].localeCompare(a[0])).map(([, u]) => u);
}

export async function fetchChessCom(username, months = 2, onStatus = () => {}, maxGames = 60, onError = () => {}) {
  const u = username.trim().toLowerCase();
  onStatus('Looking up your chess.com archive…');
  let archives = [];
  try { ({ archives } = await getJSON(`https://api.chess.com/pub/player/${encodeURIComponent(u)}/games/archives`)); }
  catch (e) { if (e.status === 404) throw e; } // the recent months can still be fetched without the list
  const games = [];
  let worked = 0, failed = null;
  for (const url of monthUrls(archives, u, months)) {
    if (games.length >= maxGames) break;
    onStatus(`Downloading ${url.split('/').slice(-2).join('/')}…`);
    let list;
    // One month failing must not lose the others.
    try { ({ games: list } = await getJSON(url)); worked++; }
    catch (e) { if (e.status !== 404) failed = e; continue; }
    const newestFirst = (list || []).filter((g) => g.rules === 'chess' && g.pgn).sort((a, b) => (b.end_time || 0) - (a.end_time || 0));
    for (const g of newestFirst) {
      if (games.length >= maxGames) break;
      try {
        const color = g.white?.username?.toLowerCase() === u ? 'w' : g.black?.username?.toLowerCase() === u ? 'b' : null;
        const game = parsePgn(g.pgn, { source: 'chess.com', id: `chess.com:${g.uuid || g.url}`, url: g.url, userColor: color });
        if (g.end_time) game.date = g.end_time * 1000;
        game.timeClass = g.time_class || game.timeClass;
        games.push(game);
      } catch (e) { console.warn('skip game', e); }
    }
  }
  if (failed && !worked) throw failed;
  if (failed) onError(failed);
  return games;
}

export async function fetchLichess(username, max = 40, onStatus = () => {}) {
  const u = username.trim();
  onStatus('Downloading your lichess games…');
  const r = await fetch(`https://lichess.org/api/games/user/${encodeURIComponent(u)}?max=${max}&clocks=true&pgnInJson=true&perfType=bullet,blitz,rapid,classical,correspondence`, {
    headers: { Accept: 'application/x-ndjson' }, cache: 'no-cache',
  });
  if (r.status === 404) throw new Error('User not found');
  if (!r.ok) throw new Error(`Server answered ${r.status}`);
  const text = await r.text();
  const games = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    try {
      const g = JSON.parse(line);
      if (g.variant !== 'standard' || !g.pgn) continue;
      const color = g.players?.white?.user?.name?.toLowerCase() === u.toLowerCase() ? 'w' : g.players?.black?.user?.name?.toLowerCase() === u.toLowerCase() ? 'b' : null;
      const game = parsePgn(g.pgn, { source: 'lichess', id: `lichess:${g.id}`, url: `https://lichess.org/${g.id}`, userColor: color });
      if (g.createdAt) game.date = g.createdAt;
      games.push(game);
    } catch (e) { console.warn('skip game', e); }
  }
  return games;
}

// Save new games, keeping anything already analysed. Returns how many were new.
export async function saveGames(games) {
  let added = 0;
  for (const g of games) {
    const old = await db.get('games', g.id);
    if (old) {
      if (!old.userColor && g.userColor) await db.put('games', { ...old, userColor: g.userColor });
      continue;
    }
    await db.put('games', g);
    added++;
  }
  return added;
}

export async function syncAccounts(onStatus = () => {}) {
  const s = settings.get();
  let all = [];
  const errors = [];
  if (s.chesscom) {
    try { all = all.concat(await fetchChessCom(s.chesscom, s.importMonths, onStatus, s.importMax || 60, (e) => errors.push(`chess.com, some games: ${e.message}`))); } catch (e) { errors.push(`chess.com: ${e.message}`); }
  }
  if (s.lichess) {
    try { all = all.concat(await fetchLichess(s.lichess, 40, onStatus)); } catch (e) { errors.push(`lichess: ${e.message}`); }
  }
  const added = await saveGames(all);
  return { added, total: all.length, errors };
}
