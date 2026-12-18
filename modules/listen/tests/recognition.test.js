import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Analyser } from '../index.js';
import { music, run, drops, barSeconds } from './helpers.js';

const fixture = (name) => JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url)));

// Real onset and bass-flux measurements (no audio) of two slow songs near 88 and 90 BPM, and one near 128.
function tempoOnFixture(name, watch) {
  const { onset, kick, fps } = fixture(name);
  const { tempo } = new Analyser(48000);
  onset.forEach((value, i) => {
    tempo.push(value, kick[i]);
    watch?.(tempo, (i + 1) / fps);
  });
  return tempo;
}

test('a slow song measured from a real first play is never taken at double tempo', () => {
  for (const [name, bpm] of [['slow-88-a.json', 88], ['slow-90-b.json', 90]]) {
    let wrong = 0;
    let firstRight = null;
    tempoOnFixture(name, (tempo, t) => {
      if (t < 4 || !tempo.hasEstimate) return;
      if (tempo.bpm > 140) wrong++;
      else if (firstRight === null && Math.abs(tempo.bpm / bpm - 1) < 0.04) firstRight = t;
    });
    assert.equal(wrong, 0, `${name}: ${wrong} analysis steps at double tempo`);
    if (name === 'slow-88-a.json') assert.ok(firstRight !== null && firstRight < 6, `${name}: right tempo at ${firstRight}`);
  }
});

test('a real 128 BPM measurement keeps its tempo', () => {
  const tempo = tempoOnFixture('mid-128.json');
  assert.ok(Math.abs(tempo.bpm - 128) < 3, `${tempo.bpm}`);
});

test('a steady pulse at 174 with a kick on every beat is still taken as 174', () => {
  const track = music({ bpm: 174, rate: 48000, sections: [['groove', 16]] });
  let early = 0;
  const { analyser } = run(track.samples, 48000, { watch: (a) => { if (a.time > 8 && a.tempo.bpm < 150) early++; } });
  assert.equal(early, 0);
  assert.ok(Math.abs(analyser.tempo.bpm - 174) <= 2);
});

test('a real 90 BPM song does not flip to 120 when the music thins out', () => {
  let off = 0;
  tempoOnFixture('slow-90-b.json', (tempo, t) => {
    if (t > 5 && Math.abs(tempo.bpm / 90 - 1) > 0.04) off++;
  });
  assert.equal(off, 0, `${off} analysis steps away from 90`);
});

test('a real change of tempo is still followed within 10 seconds', () => {
  for (const [from, to] of [[100, 140], [90, 128]]) {
    const one = music({ bpm: from, rate: 48000, sections: [['groove', Math.ceil((from * 20) / 240)]] });
    const two = music({ bpm: to, rate: 48000, sections: [['groove', Math.ceil((to * 20) / 240)]] });
    const samples = new Float32Array(one.samples.length + two.samples.length);
    samples.set(one.samples);
    samples.set(two.samples, one.samples.length);
    let followed = null;
    run(samples, 48000, { watch: (a) => { if (followed === null && a.time > one.duration && Math.abs(a.tempo.bpm / to - 1) < 0.03) followed = a.time - one.duration; } });
    assert.ok(followed !== null && followed < 10, `${from} to ${to}: ${followed}`);
  }
});

// Drops with the analyser's time when each one was reported.
function dropsWithDelay(track, rate = 48000, setup) {
  const a = new Analyser(rate);
  setup?.(a);
  const found = [];
  for (let i = 0; i < track.samples.length; i += 480) {
    for (const e of a.push(track.samples.subarray(i, i + 480))) if (e.type === 'drop') found.push({ ...e, reported: a.time });
  }
  return found;
}

test('a lone deep hit one or two beats before the drop is not the drop', () => {
  for (const [bpm, beats] of [[90, 1], [128, 2], [174, 1], [174, 2]]) {
    {
      const track = music({
        bpm,
        sections: [['groove', 5], ['breakdown', 3], ['impact', beats / 4], ['drop', 3]],
      });
      const found = dropsWithDelay(track);
      assert.equal(found.length, 1, `${bpm} bpm, impact ${beats} beats early: ${JSON.stringify(found.map((d) => d.time))}`);
      assert.ok(Math.abs(found[0].time - track.dropTimes[0]) <= 0.12, `${bpm}: drop at ${found[0].time} not ${track.dropTimes[0]}`);
    }
  }
});

test('a deep hit right after a build is not the drop either', () => {
  const track = music({ bpm: 128, sections: [['groove', 5], ['breakdown', 2], ['build', 3], ['impact', 0.5], ['drop', 3]] });
  const found = dropsWithDelay(track);
  assert.equal(found.length, 1);
  assert.ok(Math.abs(found[0].time - track.dropTimes[0]) <= 0.12);
});

test('a real drop is reported within a third of a second', () => {
  for (const bpm of [90, 128, 174]) {
    const track = music({ bpm, sections: [['groove', 5], ['breakdown', 3], ['build', 3], ['drop', 3]] });
    const found = dropsWithDelay(track);
    assert.equal(found.length, 1);
    assert.ok(found[0].reported - track.dropTimes[0] < 0.33, `${bpm}: reported ${found[0].reported - track.dropTimes[0]} s late`);
  }
});

test('a louder part that comes in with no bass gap before it is a drop', () => {
  for (const bpm of [128, 140, 174]) {
    const track = music({ bpm, sections: [['verse', 8], ['drop', 2]] });
    const found = dropsWithDelay(track);
    assert.equal(found.length, 1, `${bpm}`);
    assert.ok(Math.abs(found[0].time - track.dropTimes[0]) <= 0.3, `${bpm}: at ${found[0].time}`);
    assert.ok(found[0].reported - track.dropTimes[0] < 0.7, `${bpm}: ${found[0].reported - track.dropTimes[0]} s late`);
  }
});

test('a fuller chorus that is only a little louder than the groove is not a drop', () => {
  for (const bpm of [128]) {
    const track = music({ bpm, sections: [['groove', 6], ['chorus', 6], ['groove', 6], ['chorus', 6]] });
    assert.equal(dropsWithDelay(track).length, 0, `${bpm}`);
  }
});

const sectionsOf = (samples, rate = 48000) => run(samples, rate).events.filter((e) => e.type === 'section');

test('a steady groove gives no new part', () => {
  for (const [bpm, rate] of [[90, 44100], [128, 48000]]) {
    const track = music({ bpm, rate, sections: [['groove', Math.ceil((bpm * 40) / 240)]] });
    assert.equal(sectionsOf(track.samples, rate).length, 0, `${bpm}`);
  }
});

test('a new part is reported at its start within 6 seconds, no more than once every 8 seconds', () => {
  const track = music({ bpm: 128, sections: [['groove', 6], ['chorus', 6], ['groove', 6], ['drop', 3]] });
  const found = [];
  const a = new Analyser(48000);
  let slowest = 0;
  for (let i = 0; i < track.samples.length; i += 480) {
    for (const e of a.push(track.samples.subarray(i, i + 480))) {
      if (e.type === 'section') {
        found.push(e);
        slowest = Math.max(slowest, a.time - e.time);
      }
    }
  }
  assert.ok(slowest < 6, `reported ${slowest} s after the part began`);
  const starts = track.sections.slice(1).map((s) => s.start);
  assert.equal(found.length, starts.length, JSON.stringify(found.map((e) => e.time)));
  found.forEach((e, i) => assert.ok(Math.abs(e.time - starts[i]) <= 1, `part ${i}: ${e.time} vs ${starts[i]}`));
  for (let i = 1; i < found.length; i++) assert.ok(found[i].time - found[i - 1].time >= 8);
  assert.ok(found.every((e) => e.strength > 0 && e.strength <= 1));
});

