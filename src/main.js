import './style.css';
import { settings, exportAll, importAll, wipeAll } from './db.js';
import * as Sound from './sound.js';
import { $, openModal, closeModal, toast, layoutBoards, dataChanged, downloadText, esc, hasOverlay } from './ui.js';
import { showTab, tabBack, autoSync } from './screens/tabs.js';
import { openReview } from './screens/review.js';
import { setReviewOpener } from './screens/puzzle.js';
import { enqueuePending, onQueue } from './analyzer.js';
import { UI } from './icons.js';

setReviewOpener(openReview);
Sound.setSoundEnabled(settings.get().sound);
window.addEventListener('pointerdown', () => Sound.unlock(), { capture: true });

function seg(key, opts) {
  const v = settings.get()[key];
  return `<div class="seg" data-set="${key}" role="group">${opts.map(([val, l]) => `<button type="button" data-v="${val}" class="${String(v) === String(val) ? 'on' : ''}" aria-pressed="${String(v) === String(val)}">${l}</button>`).join('')}</div>`;
}

function showSettings() {
  const s = settings.get();
  const m = openModal(`
    <div class="modal-head"><h2>Settings</h2><button class="icon-btn" data-x aria-label="Close">${UI.close}</button></div>
    <div class="modal-body">
      <label class="field">chess.com username<input id="st-cc" value="${esc(s.chesscom)}" autocapitalize="none" spellcheck="false"></label>
      <label class="field">lichess username<input id="st-li" value="${esc(s.lichess)}" autocapitalize="none" spellcheck="false"></label>
      <div class="field">Months of chess.com games to import ${seg('importMonths', [[1, '1'], [2, '2'], [3, '3'], [6, '6']])}</div>
      <div class="field">Analysis depth ${seg('depth', [[10, 'Fast'], [14, 'Normal'], [18, 'Deep']])}</div>
      <div class="field">Processor use ${seg('speed', [['fast', 'Full speed'], ['saver', 'Battery saver']])}</div>
      <p class="fine">Deeper is more accurate but slower. Full speed analyses several positions at once; Battery saver does one at a time.</p>
      <div class="field">Scores from ${seg('scoreSide', [['mine', 'My side'], ['white', "White's side"]])}</div>
      <p class="fine">My side: plus always means you are better. White's side is the usual convention, where plus means White is better. Used in puzzles and game review.</p>
      <label class="toggle"><input type="checkbox" id="st-auto" ${s.autoAnalyze ? 'checked' : ''}><span class="track"></span><span>Analyse new games automatically</span></label>
      <label class="toggle"><input type="checkbox" id="st-sound" ${s.sound ? 'checked' : ''}><span class="track"></span><span>Sounds</span></label>
      <button class="btn btn-primary" data-save>Save</button>
      <div class="btn-row">
        <button class="btn btn-secondary btn-sm" data-export>Back up data</button>
        <button class="btn btn-secondary btn-sm" data-import>Restore backup</button>
      </div>
      <button class="btn btn-ghost" data-wipe style="color:var(--red-text)">Delete all data</button>
      <p class="fine">Everything is stored only on this device. Chess Coach is free software under the GPL-3.0 licence. Engine: Stockfish 19 lite (GPL-3). Rules: chess.js (BSD-2). Pieces: cburnett (CC BY-SA 3.0). Puzzles: Lichess puzzle database (CC0). Not affiliated with chess.com.</p>
      <input type="file" id="st-file" accept="application/json,.json" hidden>
    </div>`);
  m.onclick = async (e) => {
    const sb = e.target.closest('.seg button');
    if (sb) {
      const key = sb.parentElement.dataset.set;
      const v = sb.dataset.v;
      settings.set({ [key]: Number.isNaN(+v) ? v : +v });
      sb.parentElement.querySelectorAll('button').forEach((b) => { b.classList.toggle('on', b === sb); b.setAttribute('aria-pressed', b === sb); });
      return;
    }
    if (e.target.closest('[data-x]')) { closeModal(); return; }
    if (e.target.closest('[data-save]')) {
      settings.set({ chesscom: $('#st-cc').value.trim(), lichess: $('#st-li').value.trim(), autoAnalyze: $('#st-auto').checked, sound: $('#st-sound').checked });
      Sound.setSoundEnabled(settings.get().sound);
      closeModal();
      dataChanged('settings');
      toast('Saved');
      return;
    }
    if (e.target.closest('[data-export]')) {
      const data = await exportAll();
      downloadText(`chess-coach-backup-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(data));
      return;
    }
    if (e.target.closest('[data-import]')) { $('#st-file').click(); return; }
    const wipe = e.target.closest('[data-wipe]');
    if (wipe) {
      if (!wipe.classList.contains('armed')) { wipe.classList.add('armed'); wipe.textContent = 'Tap again to delete everything'; return; }
      await wipeAll();
      closeModal();
      dataChanged('all');
      toast('All data deleted');
    }
  };
  $('#st-file').onchange = async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    try {
      await importAll(JSON.parse(await f.text()));
      closeModal();
      dataChanged('all');
      toast('Backup restored');
    } catch (err) { toast(`Could not restore: ${err.message}`); }
  };
}
$('#btn-settings').addEventListener('click', showSettings);

layoutBoards();
showTab('home');
if (settings.get().autoAnalyze) enqueuePending();
autoSync();
document.addEventListener('visibilitychange', () => { if (!document.hidden) autoSync(); });

// Android Back button (called from MainActivity): close a dialog, then the top screen, then go to
// the previous tab. Returns false only when there is nothing left to go back to, so the app may exit.
window.__appBack = () => {
  if (!$('#modal-layer').hidden) { closeModal(); return true; }
  if (hasOverlay()) { history.back(); return true; }
  return tabBack();
};

// Say so once when a game could not be analysed.
let shownError = null;
onQueue((q) => {
  if (q.error && q.error !== shownError) toast(`Analysis stopped: ${q.error}`, 4000);
  shownError = q.error;
});
