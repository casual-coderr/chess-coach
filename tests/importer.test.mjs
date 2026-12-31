import { test } from 'node:test';
import assert from 'node:assert/strict';
globalThis.localStorage ||= { getItem: () => null, setItem() {}, removeItem() {} };
const { monthUrls, fetchChessCom } = await import('../src/importer.js');
const url = (m) => `https://api.chess.com/pub/player/someone/games/${m}`;
const short = (us) => us.map((u) => u.split('/').slice(-2).join('/'));

test('a new month is fetched even when the archive list does not have it yet', () => {
  const now = Date.parse('2026-12-31T19:00:00Z'); // 00:30 on 1 January in India
  assert.deepEqual(short(monthUrls([url('2026/11'), url('2026/12')], 'someone', 1, now)), ['2027/01', '2026/12']);
});
test('the month just ended is still fetched on the first day', () => {
  assert.deepEqual(short(monthUrls([url('2026/12'), url('2027/01')], 'someone', 1, Date.parse('2027-01-01T03:00:00Z'))), ['2027/01', '2026/12']);
});
test('mid-month nothing extra is fetched', () => {
  assert.deepEqual(short(monthUrls([url('2026/11'), url('2026/12')], 'someone', 2, Date.parse('2026-12-15T12:00:00Z'))), ['2026/12', '2026/11']);
});
test('one failing month keeps the games of the others and is reported', async () => {
  const month = new Date().toISOString().slice(0, 7).replace('-', '/');
  globalThis.fetch = async (u) => {
    if (u.endsWith('archives')) return { ok: true, status: 200, json: async () => ({ archives: [url('2020/01')] }) };
    if (u.endsWith('2020/01')) return { ok: true, status: 200, json: async () => ({ games: [{ rules: 'chess', uuid: 'x', end_time: 1577880000, white: { username: 'Someone' }, black: { username: 'b' }, pgn: '[White "Someone"]\n[Black "b"]\n[Result "1-0"]\n\n1. e4 e5 1-0' }] }) };
    return { ok: false, status: u.endsWith(month) ? 500 : 404 };
  };
  const errs = [];
  const games = await fetchChessCom('someone', 2, () => {}, 60, (e) => errs.push(e.message));
  assert.equal(games.length, 1);
  assert.deepEqual(errs, ['Server answered 500']);
});
