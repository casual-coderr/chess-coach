// Board view: renders a position, handles tap-to-move and drag-and-drop, promotion picker,
// move animations, and (for review) arrows and classification badges.
import { UI } from './icons.js';

const FILES = 'abcdefgh';
const PROMO_ORDER = ['q', 'n', 'r', 'b'];
const PROMO_NAME = { q: 'queen', n: 'knight', r: 'rook', b: 'bishop' };

export const pieceSrc = (code) => `pieces/${code}.svg`;

export function parseFen(fen) {
  const pos = {};
  const rows = fen.split(' ')[0].split('/');
  rows.forEach((row, i) => {
    let f = 0;
    for (const ch of row) {
      if (/\d/.test(ch)) { f += +ch; continue; }
      const color = ch === ch.toUpperCase() ? 'w' : 'b';
      pos[FILES[f] + (8 - i)] = color + ch.toUpperCase();
      f++;
    }
  });
  return pos;
}

export class BoardView {
  constructor(el, opts = {}) {
    this.el = el;
    this.frame = el.parentElement;
    this.interactive = !!opts.interactive;
    this.getMoves = opts.getMoves || (() => []);
    this.onMove = opts.onMove || (() => {});
    this.appRotation = opts.appRotation || (() => 0);
    this.flipped = false;
    this.ftf = false;
    this.pos = {};
    this.lastMove = null;
    this.checkSq = null;
    this.selected = null;
    this.selMoves = [];
    this.drag = null;

    this.overlay = document.createElement('div');
    this.overlay.className = 'board-overlay';
    this.frame.appendChild(this.overlay);

    this.build();
    if (this.interactive) this.bind();
  }

  // ---------- geometry ----------
  squareAt(r, c) { return this.flipped ? FILES[7 - c] + (r + 1) : FILES[c] + (8 - r); }
  disp(sq) {
    const f = sq.charCodeAt(0) - 97, rank = +sq[1];
    return this.flipped ? { r: rank - 1, c: 7 - f } : { r: 8 - rank, c: f };
  }

  build() {
    this.el.innerHTML = '';
    this.sqEls = {};
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        const sq = this.squareAt(r, c);
        const f = sq.charCodeAt(0) - 97, rank = +sq[1];
        const d = document.createElement('div');
        d.className = 'sq ' + ((f + rank) % 2 === 0 ? 'light' : 'dark');
        d.dataset.sq = sq;
        if (c === 0) d.insertAdjacentHTML('beforeend', `<span class="coord rank">${rank}</span>`);
        if (r === 7) d.insertAdjacentHTML('beforeend', `<span class="coord file">${sq[0]}</span>`);
        this.el.appendChild(d);
        this.sqEls[sq] = d;
      }
    }
  }

  setFlipped(v) {
    if (this.flipped === v) return;
    this.flipped = v;
    this.build();
    this.render();
  }

  setFaceToFace(v) {
    this.ftf = v;
    this.el.classList.toggle('ftf', v);
  }

  // ---------- state ----------
  set({ fen, lastMove = null, check = null, animate = null }) {
    this.pos = parseFen(fen);
    this.lastMove = lastMove;
    this.checkSq = check;
    this.clearSelection();
    this.closePromotion();
    this.render();
    if (animate) this.animate(animate);
  }

  clearSelection() { this.selected = null; this.selMoves = []; }

  render() {
    const targets = new Map(this.selMoves.map((m) => [m.to, m]));
    for (const [sq, el] of Object.entries(this.sqEls)) {
      el.classList.toggle('hl', !!(
        (this.lastMove && (this.lastMove.from === sq || this.lastMove.to === sq)) || this.selected === sq));
      el.classList.toggle('check', this.checkSq === sq);
      const t = targets.get(sq);
      el.classList.toggle('hint', !!t);
      el.classList.toggle('cap', !!(t && (this.pos[sq] || t.flags.includes('e'))));
      el.classList.remove('drop-target');
      const old = el.querySelector('.piece');
      const code = this.pos[sq];
      if (old && old.dataset.code === code) { old.classList.remove('ghosted'); continue; }
      if (old) old.remove();
      if (code) {
        const img = document.createElement('img');
        img.className = 'piece p' + code[0];
        img.src = pieceSrc(code);
        img.draggable = false;
        img.alt = '';
        img.dataset.code = code;
        el.appendChild(img);
      }
    }
  }

  animate(moves) {
    for (const { from, to } of moves) {
      const img = this.sqEls[to]?.querySelector('.piece');
      if (!img) continue;
      const a = this.disp(from), b = this.disp(to);
      img.classList.remove('anim');
      img.style.setProperty('--tx', `${(a.c - b.c) * 100}%`);
      img.style.setProperty('--ty', `${(a.r - b.r) * 100}%`);
      void img.offsetWidth;
      img.classList.add('anim');
      img.style.setProperty('--tx', '0%');
      img.style.setProperty('--ty', '0%');
      img.addEventListener('transitionend', () => img.classList.remove('anim'), { once: true });
    }
  }

  // ---------- input ----------
  bind() {
    this.el.addEventListener('pointerdown', (e) => this.onDown(e));
    this.el.addEventListener('pointermove', (e) => this.onDrag(e));
    this.el.addEventListener('pointerup', (e) => this.onUp(e));
    this.el.addEventListener('pointercancel', () => this.cancelDrag());
    this.el.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  sqFromPoint(x, y) {
    const el = document.elementFromPoint(x, y);
    const sq = el && el.closest && el.closest('.sq');
    return sq && this.el.contains(sq) ? sq.dataset.sq : null;
  }

  onDown(e) {
    if (e.button && e.button !== 0) return;
    const sqEl = e.target.closest('.sq');
    if (!sqEl) return;
    const sq = sqEl.dataset.sq;
    e.preventDefault();

    if (this.selected && this.selected !== sq && this.selMoves.some((m) => m.to === sq)) {
      this.tryMove(this.selected, sq);
      return;
    }
    const moves = this.getMoves(sq);
    if (!moves.length) {
      if (this.selected) { this.clearSelection(); this.render(); }
      return;
    }
    const wasSelected = this.selected === sq;
    this.selected = sq;
    this.selMoves = moves;
    this.render();
    this.drag = { sq, x: e.clientX, y: e.clientY, id: e.pointerId, started: false, wasSelected };
    try { this.el.setPointerCapture(e.pointerId); } catch {}
  }

  onDrag(e) {
    const d = this.drag;
    if (!d || e.pointerId !== d.id) return;
    if (!d.started) {
      if (Math.hypot(e.clientX - d.x, e.clientY - d.y) < 6) return;
      d.started = true;
      const src = this.sqEls[d.sq].querySelector('.piece');
      if (!src) return;
      const rect = this.sqEls[d.sq].getBoundingClientRect();
      const size = Math.min(rect.width, rect.height);
      const g = document.createElement('img');
      g.className = 'drag-ghost';
      g.src = src.src;
      g.style.width = g.style.height = size + 'px';
      d.size = size;
      d.rot = this.appRotation() + (this.ftf && src.dataset.code[0] === 'b' ? 180 : 0);
      document.body.appendChild(g);
      d.ghost = g;
      src.classList.add('ghosted');
    }
    if (d.ghost) {
      d.ghost.style.transform = `translate(${e.clientX - d.size / 2}px, ${e.clientY - d.size / 2}px) rotate(${d.rot}deg) scale(1.08)`;
      const over = this.sqFromPoint(e.clientX, e.clientY);
      if (over !== d.over) {
        if (d.over) this.sqEls[d.over].classList.remove('drop-target');
        if (over) this.sqEls[over].classList.add('drop-target');
        d.over = over;
      }
    }
  }

  onUp(e) {
    const d = this.drag;
    if (!d || e.pointerId !== d.id) return;
    this.drag = null;
    if (d.ghost) d.ghost.remove();
    if (d.started) {
      const target = this.sqFromPoint(e.clientX, e.clientY);
      if (target && target !== d.sq && this.selMoves.some((m) => m.to === target)) {
        this.tryMove(d.sq, target, true);
        return;
      }
      if (target !== d.sq) this.clearSelection();
      this.render();
    } else if (d.wasSelected) {
      this.clearSelection();
      this.render();
    }
  }

  cancelDrag() {
    if (this.drag?.ghost) this.drag.ghost.remove();
    this.drag = null;
    this.render();
  }

  tryMove(from, to, dropped = false) {
    const cands = this.selMoves.filter((m) => m.to === to);
    if (!cands.length) return;
    if (cands.some((m) => m.promotion)) {
      const color = this.pos[from][0];
      // Show the pawn on its new square while choosing.
      this.pos[to] = this.pos[from];
      delete this.pos[from];
      this.clearSelection();
      this.render();
      this.showPromotion(to, color, (p) => {
        if (p) this.onMove({ from, to, promotion: p }, { dropped });
        else this.onMove(null); // cancelled — host re-renders
      });
      return;
    }
    this.clearSelection();
    this.onMove({ from, to }, { dropped });
  }

  showPromotion(to, color, cb) {
    this.closePromotion();
    const { r, c } = this.disp(to);
    const veil = document.createElement('div');
    veil.className = 'promo-veil';
    const box = document.createElement('div');
    box.className = 'promo' + (r === 0 ? '' : ' from-bottom') + (this.ftf && color === 'b' ? ' ftf-flip' : '');
    box.style.left = `${c * 12.5}%`;
    box.style[r === 0 ? 'top' : 'bottom'] = '0';
    for (const p of PROMO_ORDER) {
      const b = document.createElement('button');
      b.innerHTML = `<img src="${pieceSrc(color + p.toUpperCase())}" alt="${PROMO_NAME[p]}">`;
      b.addEventListener('pointerdown', (e) => { e.stopPropagation(); this.closePromotion(); cb(p); });
      box.appendChild(b);
    }
    const x = document.createElement('button');
    x.className = 'cancel';
    x.innerHTML = UI.close;
    x.setAttribute('aria-label', 'Cancel promotion');
    const cancel = (e) => { e.stopPropagation(); this.closePromotion(); cb(null); };
    x.addEventListener('pointerdown', cancel);
    veil.addEventListener('pointerdown', cancel);
    box.appendChild(x);
    this.frame.append(veil, box);
    this.promo = [veil, box];
  }

  closePromotion() {
    if (this.promo) { this.promo.forEach((n) => n.remove()); this.promo = null; }
  }

  // ---------- review overlays ----------
  setOverlay({ arrows = [], badge = null, marks = [] } = {}) {
    let svg = '';
    for (const m of marks) {
      const { r, c } = this.disp(m.sq);
      svg += `<circle cx="${c * 100 + 50}" cy="${r * 100 + 50}" r="44" fill="none" stroke="${m.color || 'rgba(255,170,0,.9)'}" stroke-width="7"/>`;
    }
    for (const a of arrows) svg += this.arrowSvg(a);
    let html = `<svg viewBox="0 0 800 800">${svg}</svg>`;
    if (badge) {
      const { r, c } = this.disp(badge.sq);
      const left = Math.min((c + 1) * 12.5, 100);
      html += `<div class="sq-badge" style="left:${left}%;top:${r * 12.5}%;${c === 7 ? 'transform:translate(-85%,-15%)' : ''}">${badge.svg}</div>`;
    }
    this.overlay.innerHTML = html;
  }

  arrowSvg({ from, to, color = 'rgba(150,190,70,.85)' }) {
    const a = this.disp(from), b = this.disp(to);
    const x1 = a.c * 100 + 50, y1 = a.r * 100 + 50, x2 = b.c * 100 + 50, y2 = b.r * 100 + 50;
    const ang = Math.atan2(y2 - y1, x2 - x1);
    const len = Math.max(40, Math.hypot(x2 - x1, y2 - y1) - 18);
    const w = 11, hw = 26, hl = 38;
    const pts = [[0, -w], [len - hl, -w], [len - hl, -hw], [len, 0], [len - hl, hw], [len - hl, w], [0, w]]
      .map(([x, y]) => `${(x1 + x * Math.cos(ang) - y * Math.sin(ang)).toFixed(1)},${(y1 + x * Math.sin(ang) + y * Math.cos(ang)).toFixed(1)}`);
    return `<polygon points="${pts.join(' ')}" fill="${color}"/>`;
  }
}
