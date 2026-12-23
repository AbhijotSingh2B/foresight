import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, renameSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Analyser, makeTrack } from '../index.js';

// Generating music costs more than analysing it, so each distinct request is made once per process
// and once per machine: finished tracks are kept on disk, keyed by the generator's own source so a
// changed generator never serves stale audio. Files are written then renamed, so parallel test files can share the folder.
const generator = readFileSync(new URL('../track.js', import.meta.url));
const folder = join(tmpdir(), 'light-show-test-music-' + createHash('sha1').update(generator).digest('hex').slice(0, 12));
const made = new Map();
export function music(options) {
  const key = JSON.stringify(options);
  if (made.has(key)) return made.get(key);
  const name = join(folder, createHash('sha1').update(key).digest('hex').slice(0, 16));
  let track;
  try {
    const meta = JSON.parse(readFileSync(name + '.json', 'utf8'));
    const bytes = readFileSync(name + '.f32');
    const samples = new Float32Array(bytes.buffer, bytes.byteOffset, bytes.length / 4);
    track = { ...meta, samples: samples.slice() };
  } catch {
    track = makeTrack(options);
    try {
      mkdirSync(folder, { recursive: true });
      const { samples, ...meta } = track;
      const tag = process.pid + '.' + Math.random().toString(36).slice(2);
      writeFileSync(name + '.f32.' + tag, new Uint8Array(samples.buffer, samples.byteOffset, samples.byteLength));
      writeFileSync(name + '.json.' + tag, JSON.stringify(meta));
      renameSync(name + '.f32.' + tag, name + '.f32');
      renameSync(name + '.json.' + tag, name + '.json');
    } catch { /* the cache is only a speed-up */ }
  }
  made.set(key, track);
  return track;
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

// Repeatable random numbers for the synths.
export function seededRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const barSeconds = (bpm) => (4 * 60) / bpm;
export const grooveBars = (bpm, seconds) => Math.ceil((seconds * bpm) / 240);

// One recorded pass over a piece of music, shared by every test that only needs to look at it.
// `steps` has one entry per pushed chunk: audio time, build, moment and the three levels the tests compare.
const studied = new Map();
export function study(label, samples, rate, { chunk = 480 } = {}) {
  const key = `${label}|${rate}|${chunk}`;
  if (!studied.has(key)) {
    const steps = [];
    const { analyser, events } = run(samples, rate, {
      chunk,
      watch: (a) => steps.push({ time: a.time, build: a.build, moment: a.moment, bass: a.levels.bass, mid: a.levels.mid, high: a.levels.high }),
    });
    studied.set(key, { analyser, events, steps });
  }
  return studied.get(key);
}

export const SECTIONS = [['groove', 5], ['breakdown', 3], ['build', 2], ['drop', 3]];
export const RATE = 48000;

// The 128 BPM song and the steady groove are looked at by many tests, so each is analysed once (and quiet copies once).
export const song = () => {
  const track = music({ bpm: 128, rate: RATE, sections: [...SECTIONS, ['silence', 2]] });
  return { track, ...study('song', track.samples, RATE) };
};
// 10 bars of groove is 19 s: long enough for the tempo to settle and for 'steady' to mean something.
export const groove = () => {
  const track = music({ bpm: 128, rate: RATE, sections: [['groove', 10]] });
  return { track, ...study('groove', track.samples, RATE) };
};
export const quietGroove = () => study('quiet groove', scaled(groove().track.samples, 0.01), RATE);

