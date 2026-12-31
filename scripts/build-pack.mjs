// Builds public/puzzles/pack.json from the Lichess puzzle database (CC0, database.lichess.org).
//   node scripts/build-pack.mjs <lichess_db_puzzle.csv[.zst]> [out.json] [total]
import { spawn } from 'node:child_process';
import { createReadStream, mkdirSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PACK_THEMES, mapThemes, phaseIndex, hash32 } from '../src/logic.js';

const HEADER = 'PuzzleId,FEN,Moves,Rating,RatingDeviation,Popularity,NbPlays,Themes';
export const BANDS = [600, 800, 1000, 1200, 1400, 1600, 1800, 2000];
const band = (rating) => Math.min(BANDS.length - 1, Math.floor((rating - 600) / 200));

export async function buildPack(input, out, total = 15000) {
  const zst = input.endsWith('.zst');
  const proc = zst ? spawn('zstd', ['-dc', input], { stdio: ['ignore', 'pipe', 'inherit'] }) : null;
  const exit = proc && new Promise((res, rej) => { proc.on('error', rej); proc.on('close', res); });
  const cells = new Map(); // "theme band" -> candidates
  // Sampling by a hash of the id is spread out and gives the same pack every run.
  const trim = (list, n) => { list.sort((a, b) => a.h - b.h || (a.id < b.id ? -1 : 1)); list.length = Math.min(list.length, n); };
  let first = true, read = 0, kept = 0;
  for await (const line of createInterface({ input: zst ? proc.stdout : createReadStream(input), crlfDelay: Infinity })) {
    if (first) { first = false; if (!line.startsWith(HEADER)) throw new Error('Not the Lichess puzzle CSV'); continue; }
    if (!line) continue;
    read++;
    const [id, fen, moves, r, dev, pop, plays, themeList, url = '', tags = ''] = line.split(',');
    const rating = +r;
    if (!(rating >= 600 && rating <= 2200 && +dev <= 90 && +pop >= 90 && +plays >= 500)) continue;
    const list = themeList.split(' ');
    const themes = mapThemes(list);
    if (!themes.length || !moves.includes(' ')) continue;
    kept++;
    const key = `${themes[0]} ${band(rating)}`;
    let cell = cells.get(key);
    if (!cell) cells.set(key, (cell = []));
    cell.push({ h: hash32(id), id, fen, moves, rating, themes, phase: phaseIndex(list), url: url.replace('https://lichess.org/', ''), opening: tags.split(' ')[0] });
    if (cell.length >= 2000) trim(cell, 1000);
  }
  if (exit && (await exit) !== 0) throw new Error('zstd failed');

  // Share the total evenly; cells with too few leave their share to the rest.
  const order = [...cells.entries()].sort((a, b) => Math.min(a[1].length, 1000) - Math.min(b[1].length, 1000) || (a[0] < b[0] ? -1 : 1));
  let left = total;
  const chosen = [];
  order.forEach(([, cell], i) => {
    trim(cell, Math.min(1000, Math.floor(left / (order.length - i))));
    left -= cell.length;
    chosen.push(...cell);
  });
  chosen.sort((a, b) => PACK_THEMES.indexOf(a.themes[0]) - PACK_THEMES.indexOf(b.themes[0]) || a.rating - b.rating || (a.id < b.id ? -1 : 1));

  // Opening family: "Sicilian_Defense" from "Sicilian_Defense_Najdorf_Variation" style tags.
  const openings = [...new Set(chosen.map((x) => x.opening).filter(Boolean))].sort();
  const rows = chosen.map((x) => [x.id, x.fen, x.moves, x.rating, x.themes.map((t) => PACK_THEMES.indexOf(t)).join(''), x.phase, x.opening ? openings.indexOf(x.opening) : -1, x.url]);
  const json = `{"v":1,"source":"database.lichess.org (CC0)","themes":${JSON.stringify(PACK_THEMES)},"openings":${JSON.stringify(openings)},"rows":[\n${rows.map((x) => JSON.stringify(x)).join(',\n')}\n]}\n`;
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, json);

  const counts = {};
  for (const x of chosen) (counts[x.themes[0]] ||= BANDS.map(() => 0))[band(x.rating)]++;
  return { read, qualifying: kept, rows: rows.length, bytes: Buffer.byteLength(json), openings: openings.length, counts };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [input, out = fileURLToPath(new URL('../public/puzzles/pack.json', import.meta.url)), total] = process.argv.slice(2);
  if (!input) { console.error('usage: node scripts/build-pack.mjs <csv or csv.zst> [out.json] [total]'); process.exit(1); }
  const s = await buildPack(input, out, total ? +total : 15000);
  console.log(`read ${s.read}, qualifying ${s.qualifying}, kept ${s.rows}, ${s.openings} openings, ${s.bytes} bytes`);
  console.log(['primary theme', ...BANDS, 'total'].join('\t'));
  for (const t of PACK_THEMES) if (s.counts[t]) console.log([t, ...s.counts[t], s.counts[t].reduce((a, b) => a + b, 0)].join('\t'));
}
