import { slow } from './slow.js';
import assert from 'node:assert/strict';
import { music, run, study, drops, scaled, whiteNoise, autoGain, grooveBars, song, groove, quietGroove, SECTIONS, RATE } from './helpers.js';

slow('the start of a song after silence is not a drop', () => {
  const track = music({ bpm: 128, rate: RATE, sections: [['groove', 4]] });
  for (const silence of [1, 8]) {
    const padded = new Float32Array(Math.round(silence * RATE) + track.samples.length);
    padded.set(track.samples, Math.round(silence * RATE));
    assert.equal(drops(run(padded, RATE).events).length, 0, `${silence}s of silence`);
  }
});

slow('a song restarting after a long silence is not a drop', () => {
  const part = music({ bpm: 128, rate: RATE, sections: [['groove', 4]] }).samples;
  const gap = 4 * RATE;
  const joined = new Float32Array(part.length * 2 + gap);
  joined.set(part, 0);
  joined.set(part, part.length + gap);
  assert.equal(drops(run(joined, RATE).events).length, 0);
});

slow('quiet music behaves like loud music: same drop, no drop on a groove, same levels', () => {
  const { track } = song();
  const quiet = drops(study('quiet song', scaled(track.samples, 0.01), RATE).events);
  assert.equal(quiet.length, 1);
  assert.ok(Math.abs(quiet[0].time - track.dropTimes[0]) <= 0.12);
  assert.equal(drops(quietGroove().events).length, 0);
  // Levels are auto-levelled, so a 40 dB quieter copy must read the same once the groove has settled.
  const mean = (steps) => {
    const late = steps.filter((x) => x.time >= 8);
    return Object.fromEntries(['bass', 'mid', 'high'].map((k) => [k, late.reduce((n, x) => n + x[k], 0) / late.length]));
  };
  const loudLevels = mean(groove().steps);
  const quietLevels = mean(quietGroove().steps);
  for (const k of Object.keys(loudLevels)) assert.ok(Math.abs(loudLevels[k] - quietLevels[k]) < 0.05, `${k}: ${loudLevels[k]} vs ${quietLevels[k]}`);
});

slow('white noise gives no drops', () => {
  assert.equal(drops(run(whiteNoise(12, 44100), 44100).events).length, 0);
});

slow('survives a slow automatic gain in the capture path', () => {
  const rate = 48000;
  const track = music({ bpm: 128, rate, sections: SECTIONS });
  const found = drops(run(autoGain(track.samples, rate), rate).events);
  assert.equal(found.length, 1);
  assert.ok(Math.abs(found[0].time - track.dropTimes[0]) <= 0.12, `drop at ${found[0].time}`);

  const withGap = music({ bpm: 140, rate: 44100, sections: [['groove', 4], ['breakdown', 2], ['build', 2], ['silence', 0.25], ['drop', 3]] });
  const gapFound = drops(run(autoGain(withGap.samples, 44100), 44100).events);
  assert.equal(gapFound.length, 1);
  assert.ok(Math.abs(gapFound[0].time - withGap.dropTimes[0]) <= 0.12);

  const steady = music({ bpm: 174, rate, sections: [['groove', grooveBars(174, 12)]] });
  assert.equal(drops(run(autoGain(steady.samples, rate), rate).events).length, 0);
  assert.equal(drops(run(autoGain(whiteNoise(8, rate), rate), rate).events).length, 0);
});

