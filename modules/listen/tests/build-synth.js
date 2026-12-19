import { makeGroove } from './groove-synth.js';

// A house-style song with no bass gap: `introBars` of groove, then `buildBars` of rising noise under the same kick, then a louder groove.
// `rampBars` (default all of the build) is how long the noise keeps rising; after that it stays level. `holdRiser` keeps it going through
// the last part at its final level and makes that part no louder (a build that never drops). `fadeIn` fades the whole start in over that many seconds.
// Returns { samples, rate, buildStart, dropAt, end, bar }.
export function makeBuildSong({ bpm = 124, rate = 48000, introBars = 8, buildBars = 8, dropBars = 6, gain = 2, rampBars = buildBars, riserGain = 0.5, holdRiser = false, fadeIn = 0, seed = 5 } = {}) {
  const house = { bpm, rate, accentEvery: 0, kickSteps: [0, 1, 2, 3], snareBeats: [1, 3], hatSteps: [0.5, 1.5, 2.5, 3.5], bassSteps: [0.5, 1.5, 2.5, 3.5], seed };
  const bar = (4 * 60) / bpm;
  const a = makeGroove({ ...house, seconds: (introBars + buildBars) * bar });
  const b = makeGroove({ ...house, seconds: dropBars * bar, seed: seed + 1 });
  const samples = new Float32Array(a.samples.length + b.samples.length);
  samples.set(a.samples);
  const partGain = holdRiser ? 1 : gain;
  for (let i = 0; i < b.samples.length; i++) samples[a.samples.length + i] = b.samples[i] * partGain;
  const buildStart = introBars * bar;
  const dropAt = (introBars + buildBars) * bar;
  const from = Math.round(buildStart * rate);
  const ramp = Math.round(rampBars * bar * rate);
  const until = holdRiser ? samples.length : a.samples.length;
  let state = 99;
  let previous = 0;
  for (let i = 0; from + i < until; i++) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    const raw = (state / 4294967296) * 2 - 1;
    const bright = raw - previous;
    previous = raw;
    samples[from + i] += bright * riserGain * Math.min(1, i / ramp) ** 1.5;
  }
  if (fadeIn > 0) {
    const n = Math.round(fadeIn * rate);
    for (let i = 0; i < n && i < samples.length; i++) samples[i] *= (i / n) ** 2;
  }
  return { samples, rate, buildStart, dropAt, end: samples.length / rate, bar };
}
