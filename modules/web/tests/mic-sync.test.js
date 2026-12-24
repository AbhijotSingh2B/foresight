import test from 'node:test';
import assert from 'node:assert/strict';
import { ClickFinder, measureLag } from '../setup/sound/mic-sync.js';

const RATE = 48000;

// A room recording made up in memory: noise, plus the Sync check click (1 kHz, 2 ms rise, 40 ms fall) at each time.
function room(seconds, clickTimes, { level = 0.2, noise = 0.01, seed = 7 } = {}) {
  const out = new Float32Array(Math.round(seconds * RATE));
  let s = seed;
  const rand = () => ((s = (s * 1103515245 + 12345) % 2147483648) / 2147483648) * 2 - 1;
  for (let i = 0; i < out.length; i++) out[i] = rand() * noise;
  for (const at of clickTimes) {
    const start = Math.round(at * RATE);
    for (let i = 0; i < 0.05 * RATE && start + i < out.length; i++) {
      const t = i / RATE;
      const env = t < 0.002 ? t / 0.002 : Math.exp(-(t - 0.002) / 0.008);
      out[start + i] += level * env * Math.sin(2 * Math.PI * 1000 * t);
    }
  }
  return out;
}

// Feeds the finder in the 128-frame blocks an AudioWorklet gets.
function find(samples) {
  const finder = new ClickFinder(RATE);
  const found = [];
  for (let at = 0; at < samples.length; at += 128) found.push(...finder.push(samples.subarray(at, at + 128), at));
  return found.map((frame) => frame / RATE);
}

test('click finder: finds each click within 2 ms, in 128-frame blocks', () => {
  const times = [0.6, 1.1, 1.6, 2.1, 2.6, 3.1];
  const found = find(room(3.5, times));
  assert.equal(found.length, times.length, `found ${found}`);
  for (let i = 0; i < times.length; i++) assert.ok(Math.abs(found[i] - times[i]) < 0.002, `${found[i]} vs ${times[i]}`);
});

test('click finder: quiet clicks well over the noise are still found', () => {
  const times = [0.7, 1.2, 1.7];
  assert.equal(find(room(2, times, { level: 0.03, noise: 0.002 })).length, 3);
});

test('click finder: steady noise alone gives no clicks', () => {
  assert.deepEqual(find(room(3, [], { noise: 0.05 })), []);
});

const grid = (n, first = 1, period = 0.5) => Array.from({ length: n }, (_, i) => first + i * period);

test('lag: Live mode, speaker 200 ms late, minus the microphone latency', () => {
  const clicks = grid(20);
  const r = measureLag({ clicks, onsets: clicks.map((t) => t + 0.21), delay: 0, inputLatency: 0.01 });
  assert.equal(r.ok, true);
  assert.equal(r.ms, 200);
  assert.equal(r.heard, 20);
});

test('lag: Delayed mode takes the delay off, so only the speaker is left', () => {
  const clicks = grid(20);
  const r = measureLag({ clicks, onsets: clicks.map((t) => t + 1.5 + 0.25), delay: 1.5 });
  assert.equal(r.ok, true);
  assert.equal(r.ms, 250);
});

test('lag: odd clicks (a cough, a missed one) do not move the answer', () => {
  const clicks = grid(20);
  const onsets = clicks.slice(2).map((t, i) => t + 0.12 + (i % 2 ? 0.003 : -0.003));
  onsets.push(clicks[5] + 0.33, clicks[9] + 0.02);
  const r = measureLag({ clicks, onsets: onsets.sort((a, b) => a - b), delay: 0 });
  assert.equal(r.ok, true);
  assert.ok(Math.abs(r.ms - 120) <= 3, r.ms);
});

test('lag: in Delayed mode, clicks that skipped the cable are reported', () => {
  const clicks = grid(20);
  const r = measureLag({ clicks, onsets: clicks.map((t) => t + 0.08), delay: 1.5 });
  assert.equal(r.ok, false);
  assert.equal(r.problem, 'cable');
});

test('lag: too few clicks heard', () => {
  const clicks = grid(20);
  const r = measureLag({ clicks, onsets: clicks.slice(0, 4).map((t) => t + 0.1), delay: 0 });
  assert.equal(r.ok, false);
  assert.equal(r.problem, 'quiet');
});

test('lag: clicks all over the place', () => {
  const clicks = grid(20);
  const r = measureLag({ clicks, onsets: clicks.map((t, i) => t + 0.05 + ((i * 37) % 11) * 0.03), delay: 0 });
  assert.equal(r.ok, false);
  assert.equal(r.problem, 'noisy');
});

test('result words: what was measured and set, and what to do when it failed', async () => {
  const { micResultText } = await import('../setup/sound/mic-sync.js');
  assert.equal(micResultText({ ok: true, ms: 212 }, { set: 212, was: 0 }), 'Measured: you hear the sound 212 ms after the lights. Light timing set to +212 ms (was 0 ms).');
  assert.equal(micResultText({ ok: true, ms: 420 }, { set: 300, was: 40 }), 'Measured: you hear the sound 420 ms after the lights. Light timing set to its limit, +300 ms (was +40 ms).');
  assert.equal(micResultText({ ok: true, ms: -30 }, { set: 0, was: 0 }), 'Measured: you hear the sound 30 ms before the lights. Light timing set to 0 ms (was 0 ms).');
  assert.match(micResultText({ ok: false, problem: 'quiet' }), /Couldn't hear enough clicks/);
  assert.match(micResultText({ ok: false, problem: 'noisy' }), /didn't line up/);
  assert.match(micResultText({ ok: false, problem: 'cable' }), /CABLE Input/);
  assert.match(micResultText({ ok: false, problem: 'denied' }), /allow the microphone/);
  assert.match(micResultText({ ok: false, problem: 'unsupported' }), /can't use the microphone/);
});
