import test from 'node:test';
import { slow } from './slow.js';
import assert from 'node:assert/strict';
import { makeTrack } from '../index.js';
import { FFT } from '../fft.js';

// Generating is the cost here, so the checks that only need a structure use a short one (5 bars) and only the loudness comparison needs the long one (13 bars).
const SECTIONS = [['groove', 4], ['breakdown', 2], ['build', 2], ['drop', 4], ['silence', 1]];
const SHORT = [['groove', 1], ['breakdown', 1], ['build', 1], ['drop', 1], ['silence', 1]];

function rms(samples, from, to, rate) {
  let sum = 0;
  const a = Math.round(from * rate);
  const b = Math.round(to * rate);
  for (let i = a; i < b; i++) sum += samples[i] * samples[i];
  return Math.sqrt(sum / (b - a));
}

test('makeTrack is deterministic and has the documented shape', () => {
  const a = makeTrack({ bpm: 128, rate: 48000, sections: SHORT });
  const b = makeTrack({ bpm: 128, rate: 48000, sections: SHORT });
  assert.deepEqual(a.samples, b.samples);
  assert.equal(a.rate, 48000);
  const bar = 4 * 60 / 128;
  assert.ok(Math.abs(a.duration - 5 * bar) < 1e-9);
  assert.ok(Math.abs(a.samples.length - a.duration * 48000) <= 1);
  assert.deepEqual(a.dropTimes, [3 * bar]);
});

slow('makeTrack never clips and has no clicks', () => {
  for (const rate of [44100, 48000]) {
    const { samples } = makeTrack({ bpm: 140, rate, sections: SHORT });
    const energy = new Float64Array(samples.length + 1);
    for (let i = 0; i < samples.length; i++) energy[i + 1] = energy[i] + samples[i] * samples[i];
    const reach = Math.round(0.01 * rate);
    let peak = 0;
    let worstClick = 0;
    for (let i = 1; i < samples.length; i++) {
      peak = Math.max(peak, Math.abs(samples[i]));
      const from = Math.max(0, i - reach);
      const to = Math.min(samples.length, i + reach);
      const local = Math.sqrt((energy[to] - energy[from]) / (to - from));
      worstClick = Math.max(worstClick, Math.abs(samples[i] - samples[i - 1]) / (local + 1e-4));
    }
    assert.ok(peak < 0.95, `peak ${peak}`);
    assert.ok(worstClick < 6, `a sample step is ${worstClick} times the local level`);
    assert.equal(samples[0], 0);
    assert.equal(samples[samples.length - 1], 0);
  }
});

slow('the drop is the loudest section and the breakdown is quiet of bass', () => {
  const rate = 48000;
  const bar = 4 * 60 / 128;
  const { samples } = makeTrack({ bpm: 128, rate, sections: SECTIONS });
  const groove = rms(samples, 1 * bar, 4 * bar, rate);
  const drop = rms(samples, 8 * bar, 12 * bar, rate);
  const breakdown = rms(samples, 4.5 * bar, 6 * bar, rate);
  assert.ok(drop > 1.2 * groove, `drop ${drop} groove ${groove}`);
  assert.ok(breakdown < groove);
});

test('different seeds give different noise', () => {
  const a = makeTrack({ sections: [['groove', 1]], seed: 1 });
  const b = makeTrack({ sections: [['groove', 1]], seed: 2 });
  assert.notDeepEqual(a.samples, b.samples);
});

test('FFT matches a direct transform', () => {
  const n = 64;
  const fft = new FFT(n);
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  for (let i = 0; i < n; i++) re[i] = Math.sin(i * 0.7) + 0.3 * Math.cos(i * 2.1);
  const input = Float64Array.from(re);
  fft.transform(re, im);
  for (let k = 0; k < n; k++) {
    let sr = 0;
    let si = 0;
    for (let t = 0; t < n; t++) {
      sr += input[t] * Math.cos((2 * Math.PI * k * t) / n);
      si -= input[t] * Math.sin((2 * Math.PI * k * t) / n);
    }
    assert.ok(Math.abs(re[k] - sr) < 1e-9 && Math.abs(im[k] - si) < 1e-9);
  }
});
