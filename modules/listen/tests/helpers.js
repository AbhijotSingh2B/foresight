import { Analyser, makeTrack } from '../index.js';

// Generating music costs more than analysing it, so identical requests are made once per test file.
const made = new Map();
export function music(options) {
  const key = JSON.stringify(options);
  if (!made.has(key)) made.set(key, makeTrack(options));
  return made.get(key);
}

export function run(samples, rate, { chunk = 480, setup, watch } = {}) {
  const analyser = new Analyser(rate);
  if (setup) setup(analyser);
  const events = [];
  const sizes = Array.isArray(chunk) ? chunk : [chunk];
  let at = 0;
  let turn = 0;
  while (at < samples.length) {
    const size = sizes[turn++ % sizes.length];
    events.push(...analyser.push(samples.subarray(at, at + size)));
    at += size;
    if (watch) watch(analyser);
  }
  return { analyser, events };
}

export const drops = (events) => events.filter((e) => e.type === 'drop');

export function scaled(samples, gain) {
  return samples.map((v) => v * gain);
}

export function whiteNoise(seconds, rate, amplitude = 0.3) {
  let state = 12345;
  const out = new Float32Array(Math.round(seconds * rate));
  for (let i = 0; i < out.length; i++) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    out[i] = (state / 4294967296 * 2 - 1) * amplitude;
  }
  return out;
}

// Slow automatic gain like a sound driver's: level follower (50 ms attack, 2 s release), up to 12 dB of lift, soft limiter.
export function autoGain(samples, rate, target = 0.2) {
  const attack = 1 - Math.exp(-1 / (0.05 * rate));
  const release = 1 - Math.exp(-1 / (2 * rate));
  const maxGain = 10 ** (12 / 20);
  const out = new Float32Array(samples.length);
  let level = target;
  for (let i = 0; i < samples.length; i++) {
    const magnitude = Math.abs(samples[i]);
    level += (magnitude > level ? attack : release) * (magnitude - level);
    const gain = Math.min(maxGain, Math.max(1, target / Math.max(level, 1e-9)));
    out[i] = 0.9 * Math.tanh((samples[i] * gain) / 0.9);
  }
  return out;
}

export const barSeconds = (bpm) => (4 * 60) / bpm;
export const grooveBars = (bpm, seconds) => Math.ceil((seconds * bpm) / 240);
