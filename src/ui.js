// Small UI helpers shared by the screens.
import { parseFen, pieceSrc } from './board.js';

export const $ = (s, root = document) => root.querySelector(s);
export const $$ = (s, root = document) => [...root.querySelectorAll(s)];
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

let toastTimer;
export function toast(msg, ms = 2200) {
  const t = $('#toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), ms);
}

const layer = () => $('#modal-layer');
export function openModal(html, { dismissable = true } = {}) {
  const m = $('#modal');
  m.innerHTML = html;
  layer().hidden = false;
  layer().onpointerdown = (e) => { if (e.target === layer() && dismissable) closeModal(); };
  return m;
}
export function closeModal() { layer().hidden = true; $('#modal').innerHTML = ''; }

// Overlays (review, puzzle) live on the history stack, so Android's back button closes them.
const stack = [];
export function openOverlay(id, onClose) {
  const el = document.getElementById(id);
  el.hidden = false;
  el.style.zIndex = 50 + stack.length + 1; // later overlays always sit on top of earlier ones
  stack.push({ id, onClose });
  $('#shell').inert = true; // keyboard and screen readers stay on the screen in front
  history.pushState({ overlay: id, depth: stack.length }, '');
  layoutBoards();
}
export function closeTopOverlay() {
  const top = stack.pop();
  if (!top) return;
  document.getElementById(top.id).hidden = true;
  $('#shell').inert = stack.length > 0;
  top.onClose?.();
}
window.addEventListener('popstate', () => { if (stack.length) closeTopOverlay(); });
document.addEventListener('click', (e) => { if (e.target.closest('[data-back]')) history.back(); });
// Rows that act as buttons (game list, examples) also work from the keyboard.
document.addEventListener('keydown', (e) => {
  if ((e.key === 'Enter' || e.key === ' ') && e.target.matches?.('[role="button"]')) { e.preventDefault(); e.target.click(); }
  if (e.key === 'Escape') {
    if (!$('#modal-layer').hidden) closeModal();
    else if (stack.length) history.back();
  }
});

export const overlayOpen = (id) => stack.some((s) => s.id === id);
export const hasOverlay = () => stack.length > 0;

// Size the boards to the screen.
export function layoutBoards() {
  const W = window.innerWidth, H = window.innerHeight;
  const wide = W >= 700 && W > H * 1.05;
  for (const id of ['review', 'puzzle']) {
    const ov = document.getElementById(id);
    ov.classList.toggle('wide', wide);
    const head = ov.querySelector('.ov-head')?.offsetHeight || 56;
    let b, evalw = 0;
    if (id === 'puzzle') {
      // Edge to edge on a phone, leaving room below for the prompt and the buttons.
      if (wide) b = Math.min(H - head - 24, W - 360);
      else b = Math.min(W, H - head - 240);
      b = Math.max(240, Math.floor(b));
    } else {
      evalw = Math.round(Math.max(16, Math.min(26, W * 0.04)));
      const avH = H - head - 16 - 56 - 60;
      if (wide) b = Math.min(avH, W - 16 - 8 - Math.max(320, Math.min(440, W * 0.36)) - evalw - 6);
      else b = Math.min(W - 16 - evalw - 6, avH * 0.56);
      b = Math.max(200, Math.floor(b / 8) * 8);
    }
    ov.style.setProperty('--board', b + 'px');
    ov.style.setProperty('--evalw', evalw + 'px');
  }
}
window.addEventListener('resize', layoutBoards);

// A static thumbnail board (for examples).
export function miniBoard(fen, flipped = false) {
  const pos = parseFen(fen);
  let html = '<div class="mini-board">';
  for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) {
    const file = flipped ? 7 - c : c, rank = flipped ? r + 1 : 8 - r;
    const sq = 'abcdefgh'[file] + rank;
    const light = (file + rank) % 2 === 0;
    const p = pos[sq];
    html += `<div style="background:${light ? '#ebecd0' : '#739552'}">${p ? `<img src="${pieceSrc(p)}" alt="">` : ''}</div>`;
  }
  return html + '</div>';
}

export function fmtDate(ms) {
  if (!ms) return '';
  const d = new Date(ms);
  const now = new Date();
  const opts = d.getFullYear() === now.getFullYear() ? { month: 'short', day: 'numeric' } : { year: 'numeric', month: 'short', day: 'numeric' };
  return d.toLocaleDateString(undefined, opts);
}

export function accColor(a) {
  if (a == null) return '#b0aeac';
  if (a >= 85) return '#81b64c';
  if (a >= 70) return '#95b776';
  if (a >= 55) return '#f7c631';
  return '#ff7769';
}

// Simple pub/sub so screens refresh when data changes.
const subs = new Set();
export const onData = (fn) => { subs.add(fn); return () => subs.delete(fn); };
export const dataChanged = (what) => { for (const fn of subs) fn(what); };

export function downloadText(name, text, type = 'application/json') {
  const blob = new Blob([text], { type });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}
