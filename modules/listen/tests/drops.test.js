import { slow } from './slow.js';
import assert from 'node:assert/strict';
import { music, run, drops, barSeconds, grooveBars, song, groove, SECTIONS, RATE } from './helpers.js';

slow('a groove, breakdown, build, drop track gives exactly one drop on time', () => {
  const { track, events } = song();
  const found = drops(events);
  assert.equal(found.length, 1);
  assert.ok(Math.abs(found[0].time - track.dropTimes[0]) <= 0.12, `drop at ${found[0].time}`);
});

slow('drop is found with other section lengths, tempos and rates', () => {
  const cases = [
    { bpm: 140, rate: 44100, sections: [['groove', 6], ['breakdown', 2], ['build', 2], ['drop', 3]] },
    { bpm: 174, rate: 44100, sections: [['groove', 8], ['breakdown', 4], ['build', 3], ['drop', 3]] },
  ];
  for (const { bpm, rate, sections } of cases) {
    const track = music({ bpm, rate, sections });
    const found = drops(run(track.samples, rate).events);
    assert.equal(found.length, 1, `${bpm} ${JSON.stringify(sections)}: ${found.length} drops`);
    assert.ok(Math.abs(found[0].time - track.dropTimes[0]) <= 0.12, `${bpm}: drop at ${found[0].time} vs ${track.dropTimes[0]}`);
  }
});

slow('two separate drops are both found', () => {
  const track = music({
    bpm: 128,
    rate: 48000,
    sections: [['groove', 5], ['breakdown', 2], ['build', 2], ['drop', 3], ['breakdown', 2], ['build', 2], ['drop', 3]],
  });
  const found = drops(run(track.samples, 48000).events);
  assert.equal(found.length, 2);
  found.forEach((drop, i) => assert.ok(Math.abs(drop.time - track.dropTimes[i]) <= 0.12));
});

slow('build rises above 0.3 throughout the last build bar', () => {
  const { track, steps } = song();
  const buildEnd = track.dropTimes[0];
  const inBar = steps.filter((x) => x.time >= buildEnd - barSeconds(128) && x.time <= buildEnd - 0.05);
  assert.ok(inBar.length > 100);
  const lowest = Math.min(...inBar.map((x) => x.build));
  assert.ok(lowest > 0.3, `lowest build ${lowest}`);
});

slow('moments follow the song', () => {
  const { track, steps } = song();
  const bar = barSeconds(128);
  const seen = new Map();
  for (const x of steps) {
    const bucket = Math.floor(x.time / 0.5);
    if (!seen.has(bucket)) seen.set(bucket, x.moment);
  }
  const at = (t) => seen.get(Math.floor(t / 0.5));
  assert.equal(at(4 * bar), 'groove');
  assert.equal(at(7 * bar), 'calm');
  assert.equal(at(9.5 * bar), 'build');
  assert.equal(at(11 * bar), 'drop');
  assert.equal(at(12.5 * bar), 'drop');
  assert.equal(at(track.duration - 0.2), 'silence');
});

slow('steady groove never gives a drop', () => {
  assert.equal(drops(groove().events).length, 0);
  const slow = music({ bpm: 90, rate: 44100, sections: [['groove', grooveBars(90, 14)]] });
  assert.equal(drops(run(slow.samples, 44100).events).length, 0, '90 bpm');
});

slow('kick events land on the kicks', () => {
  const bpm = 128;
  const { track, events } = groove();
  const kicks = events.filter((e) => e.type === 'kick' && e.time > 5);
  const period = 60 / bpm;
  let found = 0;
  let beats = 0;
  for (let at = Math.ceil(5 / period) * period; at < track.duration - 0.5; at += period) {
    beats++;
    if (kicks.some((kick) => Math.abs(kick.time - at) < 0.04)) found++;
  }
  assert.ok(found >= 0.95 * beats, `${found} of ${beats} beats have a kick event`);
});

slow('hit events are rare', () => {
  const { events } = song();
  const hits = events.filter((e) => e.type === 'hit');
  for (let i = 1; i < hits.length; i++) assert.ok(hits[i].time - hits[i - 1].time >= 3.9);
  const snares = events.filter((e) => e.type === 'snare');
  assert.ok(hits.length < snares.length / 10);
});

slow('a drop starts a bar', () => {
  const { analyser, events } = song();
  const drop = drops(events)[0];
  const beat = analyser.tempo.beatAt(drop.time);
  assert.ok(Math.abs(beat - Math.round(beat)) < 0.15, `beat ${beat}`);
  assert.equal(Math.round(beat) % 4, 0);
});

// Before a song's first real bass there is nothing loud to measure the bass against, so a snare roll used to pass for the drop.
for (const [name, bpm, sections] of [
  ['8 quiet bars, a short build', 128, [['breakdown', 8], ['build', 4], ['drop', 3]]],
  ['4 quiet bars, a long build', 100, [['breakdown', 4], ['build', 8], ['drop', 3]]],
  ['a very long build', 150, [['breakdown', 4], ['build', 12], ['drop', 3]]],
]) {
  slow(`a song that starts with no bass drops once, on time: ${name}`, () => {
    const track = music({ bpm, rate: RATE, sections });
    const found = drops(run(track.samples, RATE).events).map((d) => d.time - track.dropTimes[0]);
    assert.equal(found.length, 1, `drops at ${found.map((t) => t.toFixed(1))} s from the real one`);
    assert.ok(Math.abs(found[0]) <= 0.12, `${found[0].toFixed(2)} s from the real drop`);
  });
}
