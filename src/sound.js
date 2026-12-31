// Synthesised board sounds (Web Audio) — no audio files needed.
// iOS only allows audio after a user gesture, so unlock() is called on the first tap.

let ctx = null;
let enabled = true;

export function setSoundEnabled(on) { enabled = on; }

export function unlock() {
  if (!ctx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    ctx = new AC();
  }
  if (ctx.state === 'suspended') ctx.resume();
}

function noiseBuffer(seconds) {
  const len = Math.floor(ctx.sampleRate * seconds);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3);
  return buf;
}

// A short wooden "tock": band-passed noise burst plus a quickly decaying low sine.
function knock(t, { freq = 900, body = 190, gain = 0.9, len = 0.07 } = {}) {
  const src = ctx.createBufferSource();
  src.buffer = noiseBuffer(len);
  const bp = ctx.createBiquadFilter();
  bp.type = 'bandpass'; bp.frequency.value = freq; bp.Q.value = 1.4;
  const g = ctx.createGain();
  g.gain.setValueAtTime(gain, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + len);
  src.connect(bp).connect(g).connect(ctx.destination);
  src.start(t);

  const osc = ctx.createOscillator();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(body, t);
  osc.frequency.exponentialRampToValueAtTime(body * 0.6, t + len);
  const og = ctx.createGain();
  og.gain.setValueAtTime(gain * 0.55, t);
  og.gain.exponentialRampToValueAtTime(0.001, t + len * 1.2);
  osc.connect(og).connect(ctx.destination);
  osc.start(t); osc.stop(t + len * 1.3);
}

function tone(t, freq, len, gain = 0.18, type = 'sine') {
  const osc = ctx.createOscillator();
  osc.type = type; osc.frequency.value = freq;
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(gain, t + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, t + len);
  osc.connect(g).connect(ctx.destination);
  osc.start(t); osc.stop(t + len + 0.02);
}

export function play(kind) {
  if (!enabled || !ctx || ctx.state !== 'running') return;
  const t = ctx.currentTime + 0.005;
  switch (kind) {
    case 'move': knock(t); break;
    case 'capture':
      knock(t, { freq: 1300, body: 240, gain: 1, len: 0.06 });
      knock(t + 0.045, { freq: 700, body: 160, gain: 0.7, len: 0.08 });
      break;
    case 'castle':
      knock(t); knock(t + 0.11, { freq: 800, body: 170 });
      break;
    case 'check':
      knock(t, { freq: 1100, body: 220 });
      tone(t, 880, 0.18, 0.12, 'triangle');
      break;
    case 'promote':
      knock(t); tone(t + 0.03, 660, 0.12, 0.1); tone(t + 0.1, 990, 0.16, 0.1);
      break;
    case 'illegal': tone(t, 180, 0.12, 0.15, 'square'); break;
    case 'start': tone(t, 523, 0.12, 0.12); tone(t + 0.1, 784, 0.2, 0.12); break;
    case 'end':
      tone(t, 784, 0.18, 0.13); tone(t + 0.14, 659, 0.18, 0.13); tone(t + 0.28, 523, 0.4, 0.14);
      break;
    case 'lowtime': tone(t, 1200, 0.05, 0.08, 'square'); break;
  }
}

export function soundForMove(move, chess) {
  if (chess.inCheck()) return 'check';
  if (move.promotion) return 'promote';
  if (move.flags.includes('k') || move.flags.includes('q')) return 'castle';
  if (move.captured) return 'capture';
  return 'move';
}
