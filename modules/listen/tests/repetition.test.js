import assert from 'node:assert/strict';
import test from 'node:test';
import { slow } from './slow.js';
import { Analyser, makeTrack } from '../index.js';
import { Tempo } from '../tempo.js';
import { makeGroove } from './groove-synth.js';
import { repeatRun } from '../repeat.js';
import { RATE } from './helpers.js';

function analyse(samples, { rate = RATE, mute = [] } = {}) {
  const a = new Analyser(rate);
  a.noteDetection = false;
  const events = [];
  const moods = [];
  const bpms = [];
  let last = '';
  for (let i = 0; i < samples.length; i += 480) {
    events.push(...a.push(samples.subarray(i, i + 480)));
    if (a.moment !== last) {
      moods.push({ time: a.time, mood: a.moment, build: a.build });
      last = a.moment;
    }
    if (i % rate === 0) bpms.push({ time: a.time, bpm: a.tempo.bpm, locked: a.tempo.locked });
  }
  return { a, events, moods, bpms };
}
const of = (events, type) => events.filter((e) => e.type === type);
const near = (list, t, w = 0.3) => list.some((x) => Math.abs(x - t) <= w);

test('repeatRun counts bar-spaced events of a similar size and ignores beat-spaced ones', () => {
  const items = [0, 4.7, 9.4].map((t) => ({ t, size: 2, level: 0.2 }));
  assert.equal(repeatRun(items, 14.1, 2, 3, 2.35, 0.2), 3);
  assert.equal(repeatRun(items, 14.1, 8, 3, 2.35, 0.2), 0, 'a much bigger one is a new thing');
  assert.equal(repeatRun(items, 14.1, 2, 3, 2.35, 0.8), 0, 'a much louder part is a new thing');
  const beats = [0, 0.47, 0.94].map((t) => ({ t, size: 2, level: 0.2 }));
  assert.equal(repeatRun(beats, 1.41, 2, 3, 1.88, 0.2), 0, 'a kick on every beat is not an accent');
});

slow('slow R&B groove with a repeated 2-bar accent: no drops, a few hits, few mood changes', () => {
  const g = makeGroove({ seconds: 100, sparse: true });
  const { events, moods } = analyse(g.samples);
  assert.equal(of(events, 'drop').length, 0);
  assert.ok(of(events, 'hit').length <= 4, `${of(events, 'hit').length} hits`);
  assert.ok(moods.length - 1 <= 4, `${moods.length - 1} mood changes: ${JSON.stringify(moods.map((m) => m.mood))}`);
});

slow('a lone tom or crash that stands out from the pattern is a hit, the repeated accent is not', () => {
  const bar = (60 / 102) * 4;
  const lone = [7, 12, 17, 21, 26, 31, 35, 40].map((k, i) => ({ at: k * bar + 1.75 * (bar / 4), kind: ['both', 'tom'][i % 2] }));
  const g = makeGroove({ seconds: 100, lone });
  const { events } = analyse(g.samples);
  const hits = of(events, 'hit');
  const times = hits.map((h) => h.time);
  const found = g.lone.filter((t) => near(times, t));
  assert.ok(found.length >= 0.8 * g.lone.length, `${found.length} of ${g.lone.length} lone hits`);
  const onAccents = hits.filter((h) => near(g.accents, h.time) && h.time > g.accents[3] + 1 && !near(g.lone, h.time)).length;
  assert.equal(onAccents, 0, 'repeated accents are quiet after the first few');
  assert.equal(of(events, 'drop').length, 0);
  for (const h of hits) assert.ok(h.strength >= 0 && h.strength <= 1);
  assert.ok(Math.max(...hits.filter((h) => near(g.lone, h.time)).map((h) => h.strength)) > 0.75, 'a prominent lone hit is big');
});

slow('a real build and drop after a repeating groove is still found', () => {
  const g = makeGroove({ seconds: 40 });
  const t = makeTrack({ bpm: 102, rate: RATE, sections: [['breakdown', 4], ['build', 2], ['drop', 4]] });
  const samples = new Float32Array(g.samples.length + t.samples.length);
  samples.set(g.samples);
  samples.set(t.samples, g.samples.length);
  const { events } = analyse(samples);
  const drops = of(events, 'drop');
  assert.equal(drops.length, 1);
  assert.ok(Math.abs(drops[0].time - (t.dropTimes[0] + g.samples.length / RATE)) <= 0.3);
});

slow('a build-up stays on, rising, until the drop, even through a short dip', () => {
  const track = makeTrack({ bpm: 128, rate: RATE, sections: [['groove', 5], ['breakdown', 2], ['build', 4], ['drop', 3]] });
  const samples = track.samples.slice();
  const dropAt = track.dropTimes[0];
  const dip = dropAt - 3.5;
  samples.fill(0, Math.round(dip * RATE), Math.round((dip + 0.4) * RATE));
  const an = new Analyser(RATE);
  an.noteDetection = false;
  const rows = [];
  for (let i = 0; i < samples.length; i += 480) {
    an.push(samples.subarray(i, i + 480));
    rows.push({ time: an.time, moment: an.moment, build: an.build });
  }
  const start = dropAt - 4 * ((4 * 60) / 128) + 3;
  const inside = rows.filter((r) => r.time >= start && r.time <= dropAt - 0.1);
  assert.ok(inside.length > 100);
  assert.ok(inside.every((r) => r.moment === 'build'), 'stays in build to the drop');
  const builds = inside.map((r) => r.build);
  assert.ok(Math.min(...builds.slice(Math.floor(builds.length / 2))) > 0.3, 'build value stays high in the loud last part');
});

slow('a steady half-time hip hop beat at 68 BPM locks early and shows at most one BPM change', () => {
  const g = makeGroove({ bpm: 68, seconds: 70, accentEvery: 0, hats: 16, kickSteps: [0, 0.75, 2.5], snareBeats: [1, 3] });
  const { bpms } = analyse(g.samples);
  const lockedAt = bpms.find((b) => b.locked && b.time < 10);
  assert.ok(lockedAt, 'locked within 10 s');
  assert.ok(Math.abs(lockedAt.bpm - 68) < 3, `${lockedAt.bpm}`);
  const after = bpms.filter((b) => b.time >= lockedAt.time);
  let changes = 0;
  for (let i = 1; i < after.length; i++) if (Math.abs(after[i].bpm - after[i - 1].bpm) > 0.5) changes++;
  assert.ok(changes <= 1, `${changes} BPM changes`);
});

test('a locked tempo does not jump to 3:2 or double on thin evidence, but follows clear evidence', () => {
  const tempo = new Tempo(RATE, 512, 0.02);
  const fit = { 102: 0.5, 153: 0.5, 204: 0.5 };
  tempo.fitAt = (bpm) => (bpm > 190 ? fit[204] : bpm > 130 ? fit[153] : fit[102]);
  tempo.decide(102, 0.6, 5);
  tempo.decide(102, 0.6, 5.5);
  tempo.decide(102, 0.6, 6);
  assert.ok(tempo.locked);
  for (let i = 0; i < 12; i++) tempo.decide(153, 0.6, 7 + i * 0.5);
  assert.ok(Math.abs(tempo.bpm - 102) < 2, `3:2 on equal fit: ${tempo.bpm}`);
  for (let i = 0; i < 40; i++) tempo.decide(204, 0.6, 20 + i * 0.5);
  assert.ok(Math.abs(tempo.bpm - 102) < 2, `octave on equal fit: ${tempo.bpm}`);
  fit[153] = 0.9;
  for (let i = 0; i < 24; i++) tempo.decide(153, 0.6, 50 + i * 0.5);
  assert.ok(Math.abs(tempo.bpm - 153) < 3, `clear evidence: ${tempo.bpm}`);
});

test('a mood holds for 2 bars before it changes, except silence and drops', () => {
  const tracker = new Analyser(RATE).tracker;
  const f = (time, over = {}) => ({ time, onsetTime: time, sound: true, loudness: 0.2, loudnessPeak: 0.4, bass: 0.6, brightness: 0.1, onsets: 0, kickStrength: 0, body: 0, hit: false, repeating: false, repeatAt: -Infinity, barSeconds: 2, beatSeconds: 0.5, ...over });
  let t = 0;
  const step = (seconds, over) => {
    for (let i = 0; i < seconds / tracker.dt; i++) tracker.update(f((t += tracker.dt), over), 0.5, false);
  };
  step(6);
  assert.equal(tracker.moment, 'groove');
  const entered = t;
  step(1, { bass: 0.05, loudness: 0.02 }); // the bass drops out for a second
  assert.equal(tracker.moment, 'groove', 'a one-second dip inside the first 4 s does not flip it');
  step(6, { bass: 0.6 });
  assert.equal(tracker.moment, 'groove');
  void entered;
  step(8, { bass: 0.05, loudness: 0.02 });
  assert.equal(tracker.moment, 'calm', 'a long quiet part does change it after the hold');
  step(1, { sound: false, loudness: 0 });
  assert.equal(tracker.moment, 'silence', 'silence is never held back');
});

slow('a cut to silence and back in is a small drop, in a song with no EDM drop', () => {
  const steady = makeTrack({ bpm: 128, rate: RATE, sections: [['groove', 8], ['silence', 0.5], ['groove', 4]] });
  const found = of(analyse(steady.samples).events, 'drop');
  const back = 8 * 1.875 + 0.9375;
  assert.equal(found.length, 1);
  assert.ok(Math.abs(found[0].time - back) <= 0.3, `${found[0].time} vs ${back}`);
  assert.equal(found[0].size, 'small', 'a cut in a steady groove is a small drop');
  assert.ok(found[0].strength <= 0.6);
});
