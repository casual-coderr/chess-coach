// Move-classification badges and small UI icons (all inline SVG).

export const CLASSES = {
  brilliant:  { label: 'Brilliant',  color: '#26c2a3', glyph: '!!', article: 'brilliant' },
  great:      { label: 'Great',      color: '#749bbf', glyph: '!',  article: 'a great move' },
  best:       { label: 'Best',       color: '#81b64c', glyph: 'star', article: 'best' },
  excellent:  { label: 'Excellent',  color: '#81b64c', glyph: 'thumb', article: 'excellent' },
  good:       { label: 'Good',       color: '#95b776', glyph: 'check', article: 'good' },
  book:       { label: 'Book',       color: '#a88865', glyph: 'book', article: 'a book move' },
  inaccuracy: { label: 'Inaccuracy', color: '#f7c631', glyph: '?!', article: 'an inaccuracy' },
  mistake:    { label: 'Mistake',    color: '#ffa459', glyph: '?',  article: 'a mistake' },
  miss:       { label: 'Miss',       color: '#ff7769', glyph: 'x',  article: 'a miss' },
  blunder:    { label: 'Blunder',    color: '#fa412d', glyph: '??', article: 'a blunder' },
};

export const CLASS_ORDER = ['brilliant', 'great', 'best', 'excellent', 'good', 'book', 'inaccuracy', 'mistake', 'miss', 'blunder'];

const GLYPHS = {
  star: '<path fill="#fff" d="M12 4.6l2.2 4.6 5 .6-3.7 3.4 1 5-4.5-2.5-4.5 2.5 1-5L4.8 9.8l5-.6z"/>',
  thumb: '<path fill="#fff" d="M6 10.5h2.6v8H6zM9.6 18.5V10.4L13 5.6c.7-.9 2.1-.3 1.9.8l-.6 3h3.6c1 0 1.7.9 1.5 1.9l-1.2 5.6c-.2.9-.9 1.6-1.9 1.6z"/>',
  check: '<path fill="none" stroke="#fff" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round" d="M7 12.5l3.3 3.3L17.2 9"/>',
  book: '<path fill="#fff" d="M6 6.5c2.2-.6 4.1-.3 5.4.8v10.4c-1.3-1-3.2-1.3-5.4-.8zM18 6.5c-2.2-.6-4.1-.3-5.4.8v10.4c1.3-1 3.2-1.3 5.4-.8z"/>',
  x: '<path fill="none" stroke="#fff" stroke-width="2.8" stroke-linecap="round" d="M8 8l8 8M16 8l-8 8"/>',
};

export function classIcon(cls) {
  const c = CLASSES[cls];
  if (!c) return '';
  let inner = GLYPHS[c.glyph];
  if (!inner) {
    const fs = c.glyph.length > 1 ? 11 : 14;
    inner = `<text x="12" y="12.2" text-anchor="middle" dominant-baseline="central" font-family="Segoe UI, Helvetica, Arial, sans-serif" font-weight="900" font-size="${fs}" fill="#fff" letter-spacing="-0.5">${c.glyph}</text>`;
  }
  return `<svg viewBox="0 0 24 24" aria-label="${c.label}"><circle cx="12" cy="12" r="11.5" fill="${c.color}"/>${inner}</svg>`;
}

const I = (d, extra = '') => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" ${extra}>${d}</svg>`;

export const UI = {
  close: I('<path d="M6 6l12 12M18 6L6 18"/>'),
  back: I('<path d="M20 12H4M10 6l-6 6 6 6"/>'),
  flip: I('<path d="M7 4v16M3 8l4-4 4 4M17 20V4M13 16l4 4 4-4"/>'),
  first: I('<path d="M6 5v14M19 5l-9 7 9 7z"/>'),
  last: I('<path d="M18 5v14M5 5l9 7-9 7z"/>'),
  prev: I('<path d="M15 5l-8 7 8 7"/>'),
  next: I('<path d="M9 5l8 7-8 7"/>'),
  sync: I('<path d="M20 11a8 8 0 00-14-4.5L4 9M4 4v5h5M4 13a8 8 0 0014 4.5l2-2.500M20 20v-5h-5"/>'),
  retry: I('<path d="M4 12a8 8 0 108-8 8 8 0 00-6 2.700L4 9M4 4v5h5"/>'),
  star: I('<path d="M12 3l2.6 5.6 6 .7-4.5 4.1 1.2 6L12 16.4 6.7 19.4l1.2-6L3.4 9.3l6-.7z"/>'),
  hint: I('<path d="M9 18h6M10 21h4M12 3a6 6 0 00-4 10.5c.7.7 1 1.5 1 2.5h6c0-1 .3-1.8 1-2.5A6 6 0 0012 3z"/>'),
  check: I('<path d="M5 12.5l4.5 4.500L19 7"/>'),
  undo: I('<path d="M9 14L4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 010 11H11"/>'),
  draw: '<svg viewBox="0 0 24 24"><text x="12" y="13" text-anchor="middle" dominant-baseline="central" font-family="Segoe UI, Helvetica, Arial" font-weight="800" font-size="16" fill="currentColor">½</text></svg>',
  resign: I('<path d="M5 21V4"/><path d="M5 4h11l-2 4 2 4H5"/>'),
  pause: I('<path d="M9 5v14M15 5v14"/>'),
  play: '<svg viewBox="0 0 24 24"><path fill="currentColor" d="M7 4.5v15l12-7.5z"/></svg>',
  menu: I('<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 00.3 1.8l.1.1a2 2 0 11-2.8 2.8l-.1-.1a1.7 1.7 0 00-1.8-.3 1.7 1.7 0 00-1 1.5V21a2 2 0 11-4 0v-.1a1.7 1.7 0 00-1.1-1.5 1.7 1.7 0 00-1.8.3l-.1.1a2 2 0 11-2.8-2.8l.1-.1a1.7 1.7 0 00.3-1.8 1.7 1.7 0 00-1.5-1H3a2 2 0 110-4h.1a1.7 1.7 0 001.5-1.1 1.7 1.7 0 00-.3-1.8l-.1-.1a2 2 0 112.8-2.8l.1.1a1.7 1.7 0 001.8.3H9a1.7 1.7 0 001-1.5V3a2 2 0 114 0v.1a1.7 1.7 0 001 1.5 1.7 1.7 0 001.8-.3l.1-.1a2 2 0 112.8 2.8l-.1.1a1.7 1.7 0 00-.3 1.8V9a1.7 1.7 0 001.5 1H21a2 2 0 110 4h-.1a1.7 1.7 0 00-1.5 1z"/>'),
  review: I('<path d="M12 3l2.6 5.6 6 .7-4.5 4.1 1.2 6L12 16.4 6.7 19.4l1.2-6L3.4 9.3l6-.7z"/>'),
  clock: '<svg class="clock-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5"/></svg>',
};
