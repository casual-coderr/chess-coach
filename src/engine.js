// Promise wrapper around the Stockfish WASM worker (UCI over postMessage).
// Jobs are queued so callers never talk over each other. Background work (game analysis,
// puzzle proving) runs on a small pool of workers; the puzzle screen has its own engine.
import { settings } from './db.js';

const SF_PATH = 'stockfish/stockfish-19-lite-single.js';

export class Engine {
  constructor({ hashMB = 32 } = {}) {
    this.hashMB = hashMB;
    this.listeners = new Set();
    this.queue = Promise.resolve();
    this.multiPV = 1;
    this.readyP = null;
    this.active = 0; // jobs waiting or running
  }

  start() {
    if (this.readyP) return this.readyP;
    this.lost = new Promise((_, reject) => { this.fail = reject; });
    this.lost.catch(() => {});
    this.worker = new Worker(SF_PATH);
    this.worker.onerror = () => this.terminate('Stockfish could not run on this device');
    this.worker.onmessage = (e) => {
      const line = typeof e.data === 'string' ? e.data : String(e.data);
      for (const fn of [...this.listeners]) fn(line);
    };
    this.readyP = (async () => {
      const ok = this.waitFor((l) => l === 'uciok');
      this.send('uci');
      await ok;
      this.send(`setoption name Hash value ${this.hashMB}`);
      await this.ready();
    })();
    return this.readyP;
  }

  // Drops the worker and rejects whatever was waiting on it. The next job starts a new one.
  terminate(reason = 'engine stopped') {
    this.worker?.terminate();
    this.worker = null;
    this.readyP = null;
    this.multiPV = 1;
    this.listeners.clear();
    this.fail?.(new Error(reason));
  }

  send(cmd) { this.worker?.postMessage(cmd); }

  waitFor(predicate) {
    return new Promise((resolve) => {
      const fn = (line) => {
        if (predicate(line)) { this.listeners.delete(fn); resolve(line); }
      };
      this.listeners.add(fn);
    });
  }

  async ready() {
    const r = this.waitFor((l) => l === 'readyok');
    this.send('isready');
    await r;
  }

  newGame() {
    return this.enqueue(async () => { this.send('ucinewgame'); await this.ready(); });
  }

  enqueue(fn) {
    this.active++;
    const job = this.queue.then(() => {
      const started = this.start();
      return Promise.race([started.then(fn), this.lost]);
    }).finally(() => { this.active--; });
    this.queue = job.catch(() => {});
    return job;
  }

  // Scores are from the side-to-move's point of view, as UCI reports them.
  // Returns { bestmove, lines: [{cp|mate, pv, depth}], depth }
  analyze(fen, { depth = 14, multiPV = 2, movetime = 0, nodes = 0 } = {}) {
    return this.enqueue(async () => {
      if (multiPV !== this.multiPV) {
        this.send(`setoption name MultiPV value ${multiPV}`);
        this.multiPV = multiPV;
      }
      return new Promise((resolve) => {
        const lines = [];
        let reached = 0;
        const fn = (line) => {
          if (line.startsWith('info') && line.includes(' pv ')) {
            if (line.includes('bound')) return;
            const d = +(/ depth (\d+)/.exec(line) || [])[1];
            const mpv = +((/ multipv (\d+)/.exec(line) || [])[1] || 1);
            const sc = / score (cp|mate) (-?\d+)/.exec(line);
            if (!sc) return;
            const pv = line.split(' pv ')[1].trim().split(/\s+/);
            lines[mpv - 1] = { depth: d, [sc[1]]: +sc[2], pv };
            reached = Math.max(reached, d);
          } else if (line.startsWith('bestmove')) {
            this.listeners.delete(fn);
            resolve({ bestmove: line.split(/\s+/)[1], lines: lines.filter(Boolean), depth: reached });
          }
        };
        this.listeners.add(fn);
        this.send(`position fen ${fen}`);
        let go = `go depth ${depth}`;
        if (movetime) go += ` movetime ${movetime}`;
        if (nodes) go = `go nodes ${nodes}`;
        this.send(go);
      });
    });
  }

  stop() { if (this.worker) this.send('stop'); }
}

export function poolSize(nav = globalThis.navigator, speed = settings.get().speed) {
  if (speed === 'saver') return 1;
  const cores = nav?.hardwareConcurrency || 2;
  const n = cores <= 2 ? 1 : cores <= 4 ? 2 : 3;
  return nav?.deviceMemory < 4 ? Math.max(1, n - 1) : n;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Several engines sharing a queue. map(runs, fn) calls fn(engine, item) for every item and
 * resolves to a Map item -> result. A run is a list of items one worker takes in order
 * (neighbouring positions share hash); idle workers take over the tail of the longest one.
 * A worker that fails or stalls is dropped and its items are done by the others.
 */
export class EnginePool {
  constructor({ factory = () => new Engine({ hashMB: poolSize() === 1 ? 32 : 16 }), size = poolSize, timeoutMs = 90000, idleMs = 60000, paused = () => false, pauseMs = 100, maxPauseMs = 30000 } = {}) {
    Object.assign(this, { factory, size, timeoutMs, idleMs, paused, pauseMs, maxPauseMs });
    this.workers = [];
    this.batches = [];
    this.failed = 0;
    this.timer = null;
  }

  // fresh: clear each worker's hash before its first item. When cancelled() turns true the
  // promise resolves with what was finished.
  map(runs, fn, { fresh = false, cancelled = () => false, onDone = () => {} } = {}) {
    const queue = runs.filter((r) => r.length).map((r) => [...r]);
    if (!queue.length) return Promise.resolve(new Map());
    return new Promise((resolve, reject) => {
      this.batches.push({ queue, running: new Set(), results: new Map(), fn, fresh, cancelled, onDone, resolve, reject, over: false });
      this.pump();
    });
  }

  pump() {
    if (!this.batches.length) return;
    clearTimeout(this.timer);
    const waiting = this.batches.reduce((s, b) => s + b.queue.reduce((n, r) => n + r.length, 0), 0);
    const allowed = Math.max(0, this.size() - this.failed);
    let idle = this.workers.filter((w) => !w.busy).length;
    while (idle < waiting && this.workers.length < allowed) {
      this.workers.push({ engine: this.factory(), busy: false, seen: null });
      idle++;
    }
    if (!this.workers.length) {
      const error = new Error('The chess engine could not run on this device. Close other apps and try again.');
      for (const b of [...this.batches]) this.end(b, error);
      return;
    }
    for (const w of this.workers) if (!w.busy) this.work(w);
  }

  end(batch, error) {
    if (batch.over) return;
    batch.over = true;
    this.batches = this.batches.filter((b) => b !== batch);
    if (error) batch.reject(error); else batch.resolve(batch.results);
    if (!this.batches.length) {
      this.failed = 0;
      clearTimeout(this.timer);
      this.timer = setTimeout(() => this.release(), this.idleMs);
      this.timer?.unref?.();
    }
  }

  // Frees memory and battery; workers come back with the next job.
  release() {
    if (this.batches.length) return;
    for (const w of this.workers) w.engine.terminate();
    this.workers = [];
  }

  take() {
    for (const batch of [...this.batches]) {
      if (batch.cancelled()) {
        batch.queue.length = 0;
        if (!batch.running.size) this.end(batch);
        continue;
      }
      let run = batch.queue.shift();
      if (!run) {
        const longest = [...batch.running].sort((a, b) => b.length - a.length)[0];
        if (longest?.length >= 2) run = longest.splice(Math.ceil(longest.length / 2));
      }
      if (run) { batch.running.add(run); return { batch, run }; }
    }
    return null;
  }

  // A rejection or silence from the engine itself, as opposed to a bug in the job.
  guard(promise) {
    let timer;
    const late = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('engine did not answer')), this.timeoutMs); });
    return Promise.race([promise, late])
      .catch((e) => { const err = e instanceof Error ? e : new Error(String(e)); err.engineDead = true; throw err; })
      .finally(() => clearTimeout(timer));
  }

  async work(w) {
    w.busy = true;
    const engine = { analyze: (fen, opts) => this.guard(w.engine.analyze(fen, opts)) };
    let job;
    while (this.workers.includes(w) && this.workers.length <= this.size() && (job = this.take())) {
      const { batch, run } = job;
      while (run.length) {
        for (let t = 0; t < this.maxPauseMs && this.paused() && !batch.cancelled(); t += this.pauseMs) await sleep(this.pauseMs);
        if (batch.over || batch.cancelled()) { run.length = 0; break; }
        const item = run.shift();
        try {
          if (batch.fresh && w.seen !== batch) { await this.guard(w.engine.newGame()); w.seen = batch; }
          batch.results.set(item, await batch.fn(engine, item));
          batch.onDone(batch.results.size);
        } catch (e) {
          if (!e.engineDead) { this.end(batch, e); break; }
          console.warn('dropping an engine worker:', e.message);
          batch.running.delete(run);
          batch.queue.unshift([item, ...run.splice(0)]);
          this.workers = this.workers.filter((x) => x !== w);
          this.failed++;
          w.engine.terminate();
          this.pump();
          return;
        }
      }
      batch.running.delete(run);
      if (!batch.queue.length && !batch.running.size) this.end(batch);
    }
    w.busy = false;
    // Over the size limit (the speed setting changed): retire.
    if (this.workers.length > this.size()) {
      this.workers = this.workers.filter((x) => x !== w);
      w.engine.terminate();
      this.pump();
    }
  }
}

// The puzzle screen's own engine, so it never waits behind background work.
export const auxEngine = new Engine({ hashMB: 16 });
export const enginePool = new EnginePool({ paused: () => auxEngine.active > 0 });
