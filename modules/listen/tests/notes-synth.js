import { makeTrack } from '../track.js';
import { Analyser } from '../index.js';

const TWO_PI = 2 * Math.PI;
export const hz = (midi) => 440 * 2 ** ((midi - 69) / 12);

function seededRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Adds `seconds` of a voice at `start`; the last 20 ms fade out so a cut tail cannot click.
function add(out, rate, start, seconds, gain, sampleAt) {
  const first = Math.round(start * rate);
  const count = Math.round(seconds * rate);
  const fade = Math.round(0.02 * rate);
  for (let n = 0; n < count && first + n < out.length; n++) {
    const left = count - n;
    out[first + n] += gain * (left < fade ? left / fade : 1) * sampleAt(n);
  }
}

// Karplus-Strong string: averaging lowpass in a delay loop, tuned with a first-order allpass.
export function pluck(out, rate, start, midi, seconds, gain, random) {
  const f = hz(midi);
  const total = rate / f;
  const size = Math.round(total - 1);
  const frac = total - 0.5 - size;
  const a = (1 - frac) / (1 + frac);
  const buf = new Float64Array(size);
  let last = 0;
  const corner = Math.max(2, Math.round(size * 0.18));
  for (let i = 0; i < size; i++) {
    const raw = random() * 2 - 1;
    last += 0.35 * (raw - last);
    // Half a plucked string's triangle (strong low partials), half noise (the pick's rasp).
    const triangle = i < corner ? i / corner : (size - i) / (size - corner);
    buf[i] = triangle + 0.6 * last;
  }
  let peak = 0;
  for (const v of buf) peak = Math.max(peak, Math.abs(v));
  const loss = Math.exp(-1 / (f * 1.6));
  let idx = 0;
  let previous = 0;
  let x1 = 0;
  let y1 = 0;
  add(out, rate, start, seconds, gain / peak, () => {
    const v = buf[idx];
    const averaged = loss * 0.5 * (v + previous);
    previous = v;
    const y = a * averaged + x1 - a * y1;
    x1 = averaged;
    y1 = y;
    buf[idx] = y;
    idx = (idx + 1) % size;
    return v;
  });
}

// Struck string: slightly stretched partials, high ones decaying faster, a short attack.
export function piano(out, rate, start, midi, seconds, gain) {
  const f = hz(midi);
  const partials = [];
  for (let n = 1; n <= 14; n++) {
    const freq = n * f * Math.sqrt(1 + 0.0003 * n * n);
    if (freq > 0.45 * rate) break;
    const w = (TWO_PI * freq) / rate;
    // A rotating phasor and a per-sample decay factor: no sin or exp inside the sample loop.
    partials.push({ c: Math.cos(w), s: Math.sin(w), x: 0, y: 1 / n ** 1.1, k: Math.exp(-1 / (rate * (2.2 / (1 + 0.5 * n)))) });
  }
  const attackStep = Math.exp(-1 / (0.002 * rate));
  let attack = 1;
  add(out, rate, start, seconds, gain * 0.6, () => {
    attack *= attackStep;
    let sum = 0;
    for (const p of partials) {
      const x = p.x * p.c - p.y * p.s;
      p.y = (p.x * p.s + p.y * p.c) * p.k;
      p.x = x * p.k;
      sum += p.x;
    }
    return sum * (1 - attack);
  });
}

// Harmonium-like reed: steady, odd and even partials, slow swell. Sustained instruments do not re-trigger.
export function sustained(out, rate, start, midi, seconds, gain) {
  const w = (TWO_PI * hz(midi)) / rate;
  const c = 2 * Math.cos(w);
  add(out, rate, start, seconds, gain * 0.5, (n) => {
    const env = Math.min(1, n / (0.15 * rate));
    const base = Math.sin(w * n);
    let previous = 0;
    let current = base;
    let sum = 0;
    for (let h = 1; h <= 10; h++) {
      sum += current / h;
      const next = c * current - previous;
      previous = current;
      current = next;
    }
    return sum * env;
  });
}

// A sung vowel: harmonic source with moving vibrato, formant-shaped partials and a gentle amplitude wobble.
export function voice(out, rate, start, midi, seconds, gain, formants = [[700, 110], [1200, 130], [2600, 200]]) {
  const f = hz(midi);
  const shapes = [];
  for (let h = 1; h <= 25 && h * f * 1.02 < 4500; h++) {
    let shape = 0.05;
    for (const [centre, width] of formants) shape += Math.exp(-(((h * f) - centre) ** 2) / (2 * width * width * 4));
    shapes.push(shape / h ** 0.5);
  }
  let phase = 0;
  add(out, rate, start, seconds, gain * 0.5, (n) => {
    const t = n / rate;
    const vibrato = 1 + 0.012 * Math.sin(TWO_PI * 5.5 * t) * Math.min(1, t / 0.4);
    phase += (TWO_PI * f * vibrato) / rate;
    const wobble = 1 + 0.15 * Math.sin(TWO_PI * 3.1 * t + 1);
    const c = Math.cos(phase);
    const s = Math.sin(phase);
    // Chebyshev-style recurrence gives sin(h*phase) for every harmonic from one sin and one cos.
    let previous = 0;
    let current = s;
    let sum = 0;
    for (let h = 0; h < shapes.length; h++) {
      sum += shapes[h] * current;
      const next = 2 * c * current - previous;
      previous = current;
      current = next;
    }
    return sum * wobble * Math.min(1, t / 0.2);
  });
}

// A seeded melody. Returns the samples and the true onsets.
export function melody({ instrument = 'guitar', notes = 40, rate = 48000, seed = 7, low = 40, high = 88, gap = [0.3, 0.7],
  chordShare = 0, drums = 0, seconds, level = 0.5 } = {}) {
  const random = seededRandom(seed);
  const truth = [];
  let at = 0.6;
  for (let i = 0; i < notes; i++) {
    const midi = Math.round(low + random() * (high - low));
    const pitches = [midi];
    if (random() < chordShare) pitches.push(Math.min(high, midi + [3, 4, 7][Math.floor(random() * 3)]), Math.min(high, midi + 7 + Math.round(random() * 5)));
    truth.push({ time: at, pitches: [...new Set(pitches)] });
    at += gap[0] + random() * (gap[1] - gap[0]);
  }
  const duration = seconds ?? at + 1;
  const length = Math.round(duration * rate);
  const mix = new Float64Array(length);
  const play = { guitar: pluck, piano, harmonium: sustained, voice }[instrument];
  truth.forEach((note, i) => {
    const next = truth[i + 1]?.time ?? duration;
    note.pitches.forEach((midi, j) => {
      const seconds = instrument === 'guitar' || instrument === 'piano' ? Math.min(2.2, duration - note.time) : Math.max(0.2, next - note.time + 0.1);
      const gain = 0.7 + 0.3 * random();
      if (play === pluck) pluck(mix, rate, note.time + j * 0.012 * (note.pitches.length > 1), midi, seconds, gain, random);
      else play(mix, rate, note.time + j * 0.012 * (note.pitches.length > 1), midi, seconds, gain);
    });
  });
  let peak = 0;
  for (const v of mix) peak = Math.max(peak, Math.abs(v));
  const samples = new Float32Array(length);
  for (let i = 0; i < length; i++) samples[i] = (mix[i] / peak) * level;
  if (drums > 0) {
    const bars = Math.ceil(duration / ((4 * 60) / 120));
    const track = makeTrack({ bpm: 120, rate, sections: [['drums', bars]] });
    for (let i = 0; i < length; i++) samples[i] += track.samples[i] * drums;
  }
  return { samples, rate, truth, duration };
}

export function drumsOnly({ seconds = 40, rate = 48000, bpm = 128 } = {}) {
  const bars = Math.ceil((seconds * bpm) / 240);
  const track = makeTrack({ bpm, rate, sections: [['drums', bars]] });
  return { samples: track.samples, rate, duration: track.duration };
}

export function notesOf(samples, rate, { chunk = 480, setup } = {}) {
  const analyser = new Analyser(rate);
  if (setup) setup(analyser);
  const notes = [];
  for (let at = 0; at < samples.length; at += chunk) {
    for (const e of analyser.push(samples.subarray(at, at + chunk))) if (e.type === 'note') notes.push(e);
  }
  return notes;
}

const midiOfPitch = (pitch) => 40 + 56 * pitch;

// Recall and precision with a 30 ms onset window, pitch errors in semitones, octave errors apart.
export function score(notes, truth, tolerance = 0.03) {
  const used = new Set();
  let matchedTruth = 0;
  let matchedNotes = 0;
  let exact = 0;
  let octave = 0;
  let judged = 0;
  const offsets = [];
  truth.forEach((t) => {
    let found = false;
    notes.forEach((n, i) => {
      if (Math.abs(n.time - t.time) > tolerance) return;
      if (!used.has(i)) {
        used.add(i);
        matchedNotes++;
      }
      found = true;
    });
    if (found) matchedTruth += 1;
  });
  // Pitch: each true pitch gets the nearest detected note near its onset.
  truth.forEach((t) => {
    const near = notes.filter((n) => Math.abs(n.time - t.time) <= tolerance);
    if (!near.length) return;
    offsets.push(...near.map((n) => n.time - t.time));
    for (const pitch of t.pitches) {
      judged++;
      let best = Infinity;
      for (const n of near) best = Math.min(best, Math.abs(midiOfPitch(n.pitch) - pitch));
      if (best <= 1) exact++;
      else if (Math.abs(best - 12) <= 1 || Math.abs(best - 24) <= 1) octave++;
    }
  });
  const pitched = truth.reduce((a, t) => a + t.pitches.length, 0);
  return {
    recall: matchedTruth / truth.length,
    precision: notes.length ? matchedNotes / notes.length : 1,
    within1: judged ? exact / judged : 0,
    octave: judged ? octave / judged : 0,
    fired: notes.length,
    onsets: truth.length,
    pitched,
    offset: offsets.length ? offsets.reduce((a, b) => a + b, 0) / offsets.length : 0,
  };
}
