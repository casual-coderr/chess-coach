// Opening book: labels "Book" moves and names the opening in review.
// Data: lichess-org/chess-openings (CC0), ~3,900 named lines, precomputed into position hashes
// (openings-book.json). The file is only fetched the first time a game is analysed (imports),
// so it costs nothing at app start; lookups afterwards are a single hash probe per move.
let BOOK = null, loading = null;
export function loadBook() {
  return (loading ||= import('./openings-book.json').then((m) => { BOOK = m.default; }));
}

// Must match the hash used when the book was generated.
const hash = (s) => {
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); h1 = Math.imul(h1 ^ c, 2654435761); h2 = Math.imul(h2 ^ c, 1597334677); }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
};
const key = (fen) => hash(fen.split(' ').slice(0, 4).join(' '));

export function isBookPosition(fen) { return !!BOOK && key(fen) in BOOK.pos; }

// Name of the deepest named book position reached among the given FENs.
export function openingName(fens) {
  let name = '';
  if (!BOOK) return name;
  for (const f of fens) {
    const i = BOOK.pos[key(f)];
    if (i === undefined) break;
    if (i >= 0) name = BOOK.names[i];
  }
  return name;
}
