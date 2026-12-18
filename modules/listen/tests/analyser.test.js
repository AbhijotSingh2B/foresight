import test from 'node:test';
import assert from 'node:assert/strict';
import { Analyser } from '../index.js';
import { music, run, drops, scaled, whiteNoise, autoGain, barSeconds, grooveBars } from './helpers.js';

const SECTIONS = [['groove', 5], ['breakdown', 3], ['build', 2], ['drop', 3]];

function nearestBeatDistance(time, period) {
  const offset = time % period;
  return Math.min(offset, period - offset);
}

test('tempo within 2 BPM at several tempos and rates', () => {
  for (const [rate, tempos] of [[44100, [90, 174]], [48000, [128]]]) {
    for (const bpm of tempos) {
      const track = music({ bpm, rate, sections: [['groove', grooveBars(bpm, 16)]] });
      const { analyser } = run(track.samples, rate);
      assert.ok(Math.abs(analyser.tempo.bpm - bpm) <= 2, `${bpm} at ${rate}: got ${analyser.tempo.bpm}`);
      assert.ok(analyser.tempo.locked, `${bpm} at ${rate} should be locked`);
    }
  }
});

test('tempo works at 96 kHz', () => {
  const track = music({ bpm: 128, rate: 96000, sections: [['groove', 8]] });
  const { analyser } = run(track.samples, 96000, { chunk: 1000 });
  assert.ok(Math.abs(analyser.tempo.bpm - 128) <= 2);
});

test('beat phase stays within 40 ms of the true beats after 10 s', () => {
  for (const [bpm, rate] of [[90, 44100], [174, 48000]]) {
    const track = music({ bpm, rate, sections: [['groove', grooveBars(bpm, 16)]] });
    const period = 60 / bpm;
    let worst = 0;
    let previous = null;
    let previousTime = 0;
    let largestStep = 0;
    run(track.samples, rate, {
      chunk: 4800,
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
    assert.ok(worst < 0.04, `${bpm} at ${rate}: phase error ${worst}`);
    assert.ok(largestStep < 0.1, `${bpm} at ${rate}: beat jumped by ${largestStep}`);
  }
});

test('a groove, breakdown, build, drop track gives exactly one drop on time', () => {
  const track = music({ bpm: 128, rate: 48000, sections: SECTIONS });
  const found = drops(run(track.samples, 48000).events);
  assert.equal(found.length, 1);
  assert.ok(Math.abs(found[0].time - track.dropTimes[0]) <= 0.12, `drop at ${found[0].time}`);
});

test('drop is found with other section lengths, tempos, rates and a one-beat silence', () => {
  const cases = [
    { bpm: 140, rate: 44100, sections: [['groove', 10], ['breakdown', 2], ['build', 2], ['drop', 3]] },
    { bpm: 174, rate: 44100, sections: [['groove', 8], ['breakdown', 4], ['build', 3], ['drop', 3]] },
  ];
  for (const { bpm, rate, sections } of cases) {
    const track = music({ bpm, rate, sections });
    const found = drops(run(track.samples, rate).events);
    assert.equal(found.length, 1, `${bpm} ${JSON.stringify(sections)}: ${found.length} drops`);
    assert.ok(Math.abs(found[0].time - track.dropTimes[0]) <= 0.12, `${bpm}: drop at ${found[0].time} vs ${track.dropTimes[0]}`);
  }
});

test('two separate drops are both found', () => {
  const track = music({
    bpm: 128,
    rate: 48000,
    sections: [['groove', 5], ['breakdown', 2], ['build', 2], ['drop', 3], ['breakdown', 2], ['build', 2], ['drop', 3]],
  });
  const found = drops(run(track.samples, 48000).events);
  assert.equal(found.length, 2);
  found.forEach((drop, i) => assert.ok(Math.abs(drop.time - track.dropTimes[i]) <= 0.12));
});

test('build rises above 0.3 throughout the last build bar', () => {
  const bpm = 128;
  const track = music({ bpm, rate: 48000, sections: SECTIONS });
  const bar = barSeconds(bpm);
  const buildEnd = track.dropTimes[0];
  let lowest = 1;
  run(track.samples, 48000, {
    watch: (a) => {
      if (a.time >= buildEnd - bar && a.time <= buildEnd - 0.05) lowest = Math.min(lowest, a.build);
    },
  });
  assert.ok(lowest > 0.3, `lowest build ${lowest}`);
});

test('moments follow the song', () => {
  const track = music({ bpm: 128, rate: 48000, sections: [...SECTIONS, ['silence', 2]] });
  const bar = barSeconds(128);
  const seen = new Map();
  run(track.samples, 48000, {
    watch: (a) => {
      const bucket = Math.floor(a.time / 0.5);
      if (!seen.has(bucket)) seen.set(bucket, a.moment);
    },
  });
  const at = (t) => seen.get(Math.floor(t / 0.5));
  assert.equal(at(4 * bar), 'groove');
  assert.equal(at(7 * bar), 'calm');
  assert.equal(at(9.5 * bar), 'build');
  assert.equal(at(11 * bar), 'drop');
  assert.equal(at(12.5 * bar), 'drop');
  assert.equal(at(track.duration - 0.2), 'silence');
});

test('steady groove never gives a drop', () => {
  for (const [bpm, rate] of [[128, 48000], [90, 44100]]) {
    const track = music({ bpm, rate, sections: [['groove', grooveBars(bpm, 18)]] });
    assert.equal(drops(run(track.samples, rate).events).length, 0, `${bpm}`);
  }
});

test('the start of a song after silence is not a drop', () => {
  for (const silence of [1, 8]) {
    const track = music({ bpm: 128, rate: 48000, sections: [['groove', 8]] });
    const padded = new Float32Array(Math.round(silence * 48000) + track.samples.length);
    padded.set(track.samples, Math.round(silence * 48000));
    assert.equal(drops(run(padded, 48000).events).length, 0, `${silence}s of silence`);
  }
});

test('a song restarting after a long silence is not a drop', () => {
  const song = music({ bpm: 128, rate: 48000, sections: [['groove', 8]] }).samples;
  const gap = 4 * 48000;
  const joined = new Float32Array(song.length * 2 + gap);
  joined.set(song, 0);
  joined.set(song, song.length + gap);
  assert.equal(drops(run(joined, 48000).events).length, 0);
});

test('quiet music behaves like loud music', () => {
  const track = music({ bpm: 128, rate: 48000, sections: SECTIONS });
  const quiet = scaled(track.samples, 0.01);
  const found = drops(run(quiet, 48000).events);
  assert.equal(found.length, 1);
  assert.ok(Math.abs(found[0].time - track.dropTimes[0]) <= 0.12);
  const groove = music({ bpm: 128, rate: 48000, sections: [['groove', 8]] });
  assert.equal(drops(run(scaled(groove.samples, 0.01), 48000).events).length, 0);
});

test('levels match between loud and quiet copies', () => {
  const track = music({ bpm: 128, rate: 48000, sections: [['groove', 8]] });
  const sample = (samples) => {
    const total = { bass: 0, mid: 0, high: 0 };
    let frames = 0;
    run(samples, 48000, {
      watch: (a) => {
        if (a.time < 8) return;
        frames++;
        for (const k of Object.keys(total)) total[k] += a.levels[k];
      },
    });
    return Object.fromEntries(Object.entries(total).map(([k, v]) => [k, v / frames]));
  };
  const loud = sample(track.samples);
  const quiet = sample(scaled(track.samples, 0.01));
  for (const k of Object.keys(loud)) assert.ok(Math.abs(loud[k] - quiet[k]) < 0.05, `${k}: ${loud[k]} vs ${quiet[k]}`);
});

test('results do not depend on chunk size', () => {
  const track = music({ bpm: 128, rate: 44100, sections: [['groove', 4], ['breakdown', 2], ['build', 2], ['drop', 2]] });
  const reference = run(track.samples, 44100, { chunk: 480 });
  const odd = run(track.samples, 44100, { chunk: [1, 7, 333, 1021, 4999, 2, 480] });
  assert.deepEqual(odd.events, reference.events);
  assert.equal(odd.analyser.tempo.bpm, reference.analyser.tempo.bpm);
  assert.equal(odd.analyser.tempo.beatAt(40), reference.analyser.tempo.beatAt(40));
  assert.deepEqual(odd.analyser.levels, reference.analyser.levels);
  assert.equal(odd.analyser.time, reference.analyser.time);
});

test('white noise gives no drops', () => {
  for (const rate of [44100]) {
    assert.equal(drops(run(whiteNoise(20, rate), rate).events).length, 0);
  }
});

test('kick events land on the kicks', () => {
  const bpm = 128;
  const track = music({ bpm, rate: 48000, sections: [['groove', 12]] });
  const kicks = run(track.samples, 48000).events.filter((e) => e.type === 'kick' && e.time > 5);
  const period = 60 / bpm;
  let found = 0;
  let beats = 0;
  for (let at = Math.ceil(5 / period) * period; at < track.duration - 0.5; at += period) {
    beats++;
    if (kicks.some((kick) => Math.abs(kick.time - at) < 0.04)) found++;
  }
  assert.ok(found >= 0.95 * beats, `${found} of ${beats} beats have a kick event`);
});

test('hit events are rare', () => {
  const track = music({ bpm: 128, rate: 48000, sections: SECTIONS });
  const { events } = run(track.samples, 48000);
  const hits = events.filter((e) => e.type === 'hit');
  for (let i = 1; i < hits.length; i++) assert.ok(hits[i].time - hits[i - 1].time >= 3.9);
  const snares = events.filter((e) => e.type === 'snare');
  assert.ok(hits.length < snares.length / 10);
});

test('sensitivity and expectDrop change how easily drops are found', () => {
  const track = music({ bpm: 128, rate: 48000, sections: [['groove', 6], ['breakdown', 1], ['drop', 2]] });
  const count = (setup) => drops(run(track.samples, 48000, { setup }).events).length;
  assert.equal(count((a) => { a.sensitivity = 0; }), 0);
  assert.equal(count((a) => { a.sensitivity = 1; }), 1);
  assert.equal(count((a) => { a.expectDrop = true; }), 1);
});

test('manual tempo is used and held', () => {
  const track = music({ bpm: 128, rate: 48000, sections: [['groove', 12]] });
  const { analyser } = run(track.samples.subarray(0, 48000 * 20), 48000, {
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

test('a drop starts a bar', () => {
  const track = music({ bpm: 128, rate: 48000, sections: SECTIONS });
  const { analyser, events } = run(track.samples, 48000);
  const drop = drops(events)[0];
  const beat = analyser.tempo.beatAt(drop.time);
  assert.ok(Math.abs(beat - Math.round(beat)) < 0.15, `beat ${beat}`);
  assert.equal(Math.round(beat) % 4, 0);
});

test('onFrame fires at the hop rate with steady times and linear measurements', () => {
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

test('survives a slow automatic gain in the capture path', () => {
  const rate = 48000;
  const track = music({ bpm: 128, rate, sections: SECTIONS });
  const found = drops(run(autoGain(track.samples, rate), rate).events);
  assert.equal(found.length, 1);
  assert.ok(Math.abs(found[0].time - track.dropTimes[0]) <= 0.12, `drop at ${found[0].time}`);

  const withGap = music({ bpm: 140, rate: 44100, sections: [['groove', 6], ['breakdown', 2], ['build', 2], ['silence', 0.25], ['drop', 3]] });
  const gapFound = drops(run(autoGain(withGap.samples, 44100), 44100).events);
  assert.equal(gapFound.length, 1);
  assert.ok(Math.abs(gapFound[0].time - withGap.dropTimes[0]) <= 0.12);

  const groove = music({ bpm: 174, rate, sections: [['groove', grooveBars(174, 16)]] });
  assert.equal(drops(run(autoGain(groove.samples, rate), rate).events).length, 0);
  assert.equal(drops(run(autoGain(whiteNoise(10, rate), rate), rate).events).length, 0);
});

test('uses a small share of one core', () => {
  const track = music({ bpm: 128, rate: 48000, sections: SECTIONS });
  const started = performance.now();
  run(track.samples, 48000);
  const share = (performance.now() - started) / 1000 / track.duration;
  assert.ok(share < 0.1, `cpu share ${share}`);
});

test('a groove with a sparse bass line does not flicker between calm and groove', () => {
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
