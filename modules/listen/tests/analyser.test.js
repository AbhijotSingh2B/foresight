import test from 'node:test';
import { slow } from './slow.js';
import assert from 'node:assert/strict';
import { Analyser } from '../index.js';
import { music, run, scaled, grooveBars } from './helpers.js';

const SECTIONS = [['groove', 5], ['breakdown', 3], ['build', 2], ['drop', 3]];
const RATE = 48000;

function nearestBeatDistance(time, period) {
  const offset = time % period;
  return Math.min(offset, period - offset);
}

// One pass per case checks the tempo, the lock and the beat phase: a 10 s lead is needed for the phase, so the tracks run 16 s.
// 96 kHz runs a shorter track in bigger chunks, since it only has to show the rate does not matter.
slow('tempo within 2 BPM and beat phase within 40 ms after 10 s, at several tempos and rates', () => {
  const cases = [
    { bpm: 90, rate: 44100, seconds: 16, chunk: 4800 },
    { bpm: 174, rate: 44100, seconds: 16, chunk: 4800 },
    { bpm: 128, rate: 48000, seconds: 16, chunk: 4800 },
    { bpm: 128, rate: 96000, seconds: 12, chunk: 1000 },
  ];
  for (const { bpm, rate, seconds, chunk } of cases) {
    const track = music({ bpm, rate, sections: [['groove', grooveBars(bpm, seconds)]] });
    const period = 60 / bpm;
    let worst = 0;
    let previous = null;
    let previousTime = 0;
    let largestStep = 0;
    const { analyser } = run(track.samples, rate, {
      chunk,
      watch: (a) => {
        if (a.time < 10) return;
        const beat = a.tempo.beatAt(a.time);
        const modelBeatTime = a.time - (beat - Math.round(beat)) * a.tempo.period;
        worst = Math.max(worst, nearestBeatDistance(modelBeatTime + 100 * period, period));
        if (previous !== null) {
          largestStep = Math.max(largestStep, Math.abs(beat - previous - (a.time - previousTime) / a.tempo.period));
        }
        previous = beat;
        previousTime = a.time;
      },
    });
    const label = `${bpm} at ${rate}`;
    assert.ok(Math.abs(analyser.tempo.bpm - bpm) <= 2, `${label}: got ${analyser.tempo.bpm}`);
    assert.ok(analyser.tempo.locked, `${label} should be locked`);
    assert.ok(worst < 0.04, `${label}: phase error ${worst}`);
    assert.ok(largestStep < 0.1, `${label}: beat jumped by ${largestStep}`);
  }
});

slow('manual tempo is used and held', () => {
  const track = music({ bpm: 128, rate: 48000, sections: [['groove', 6]] });
  const { analyser } = run(track.samples.subarray(0, 48000 * 12), 48000, {
    setup: (a) => a.tempo.setManual(100, 0),
  });
  assert.ok(Math.abs(analyser.tempo.bpm - 100) < 1e-9);
  assert.ok(analyser.tempo.locked);
  const fresh = new Analyser(48000);
  fresh.tempo.setManual(120, 2);
  assert.equal(fresh.tempo.bpm, 120);
  const onBeat = fresh.tempo.beatAt(2);
  assert.equal(onBeat, Math.round(onBeat));
  assert.ok(Math.abs(fresh.tempo.beatAt(3) - onBeat - 2) < 1e-9);
});

slow('onFrame fires at the hop rate with steady times and linear measurements', () => {
  const rate = 48000;
  const track = music({ bpm: 128, rate, sections: [['groove', 6]] });
  const collect = (samples) => {
    const frames = [];
    const { analyser } = run(samples, rate, { setup: (a) => { a.onFrame = (f) => frames.push({ ...f }); } });
    return { frames, analyser };
  };
  const loud = collect(track.samples);
  const quiet = collect(scaled(track.samples, 0.1));
  const hop = loud.analyser.hop;
  assert.equal(loud.frames.length, Math.floor(track.samples.length / hop));
  assert.ok(Math.abs(hop / rate - 1 / 93.75) < 0.0005);
  for (let i = 1; i < loud.frames.length; i++) {
    assert.ok(Math.abs(loud.frames[i].time - loud.frames[i - 1].time - hop / rate) < 1e-9);
  }
  for (let i = 0; i < loud.frames.length; i++) {
    for (const key of ['loud', 'bass', 'low', 'mid', 'high', 'air']) {
      const a = loud.frames[i][key];
      const b = quiet.frames[i][key];
      if (a > 1e-3) assert.ok(Math.abs(b / a - 0.1) < 0.01, `${key} frame ${i}: ${b / a}`);
    }
  }
  assert.ok(loud.frames.some((f) => f.kick > 0.5 && f.onset > 0));
});

// Wall-clock timing is noisy on a busy machine: warm up, measure this process's CPU time, take the median of three runs, and use a
// bound several times above the real cost (about 2 % of one core) that still catches an analyser that cannot keep up.
slow('uses a small share of one core', () => {
  const track = music({ bpm: 128, rate: RATE, sections: SECTIONS });
  const part = track.samples.subarray(0, 8 * RATE);
  run(part.subarray(0, 2 * RATE), RATE);
  const shares = [];
  for (let i = 0; i < 3; i++) {
    const started = process.cpuUsage();
    run(part, RATE);
    const spent = process.cpuUsage(started);
    shares.push((spent.user + spent.system) / 1e6 / 8);
  }
  shares.sort((a, b) => a - b);
  assert.ok(shares[1] < 0.2, `cpu share ${shares}`);
});

slow('a groove with a sparse bass line does not flicker between calm and groove', () => {
  const rate = 48000;
  const samples = new Float32Array(rate * 24);
  for (let i = 0; i < samples.length; i++) {
    const t = i / rate;
    const sinceBass = t % 1.7;
    samples[i] = 0.5 * Math.sin(2 * Math.PI * 60 * t) * Math.exp(-sinceBass * 8) + 0.08 * Math.sin(2 * Math.PI * 900 * t) * Math.exp(-(t % 0.425) * 6);
  }
  const a = new Analyser(rate);
  let changes = 0;
  let last = null;
  for (let i = 0; i < samples.length; i += 480) {
    a.push(samples.subarray(i, i + 480));
    if (a.time > 5 && a.moment !== last) {
      if (last !== null) changes++;
      last = a.moment;
    }
  }
  assert.ok(changes <= 2, `${changes} mood changes in 19 s`);
});

test('tempo does not swap between half and double time on a short lead, but follows song memory', () => {
  const { tempo } = new Analyser(48000);
  tempo.setPeriod(60 / 176, 0);
  tempo.hasEstimate = true;
  for (let i = 0; i < 20; i++) tempo.decide(88, 0.9, i / 2);
  assert.ok(Math.abs(tempo.bpm - 176) < 1);
  tempo.expectedBpm = 88;
  for (let i = 0; i < 6; i++) tempo.decide(176, 0.9, 10 + i / 2);
  assert.ok(Math.abs(tempo.bpm - 88) < 1);
});

const feedFor = (analyser, seconds, loudness) => {
  const amplitudes = new Array(5).fill(loudness / Math.sqrt(5));
  for (let i = 0; i < seconds * 93.75; i++) analyser.feedFrame(loudness, amplitudes);
};

test('quiet sound after a very loud passage is heard again once the loudness peak has come down', () => {
  const analyser = new Analyser(RATE);
  feedFor(analyser, 5, 1);
  feedFor(analyser, 200, 0.005); // under 1% of the loud passage, but far above absolute silence
  assert.ok(analyser.loudnessPeak < 0.01, `peak ${analyser.loudnessPeak}`);
  assert.ok(analyser.levels.mid > 0.5, `mid level ${analyser.levels.mid}`);
});

test('true silence leaves the loudness peak where it was', () => {
  const analyser = new Analyser(RATE);
  feedFor(analyser, 5, 1);
  const peak = analyser.loudnessPeak;
  feedFor(analyser, 60, 1e-4);
  assert.equal(analyser.loudnessPeak, peak);
  assert.equal(analyser.levels.mid < 0.01, true);
});
