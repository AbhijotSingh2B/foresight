import assert from 'node:assert/strict';
import { slow } from './slow.js';
import { Analyser } from '../index.js';
import { makeBuildSong } from './build-synth.js';
import { RATE } from './helpers.js';

function run(samples) {
  const a = new Analyser(RATE);
  a.noteDetection = false;
  const rows = [];
  const drops = [];
  for (let i = 0; i < samples.length; i += 480) {
    for (const e of a.push(samples.subarray(i, i + 480))) if (e.type === 'drop') drops.push(e);
    rows.push({ time: a.time, moment: a.moment, build: a.build });
  }
  return { rows, drops };
}
const span = (rows, moment) => {
  const hit = rows.filter((r) => r.moment === moment);
  return hit.length ? { from: hit[0].time, to: hit[hit.length - 1].time } : null;
};

slow('a song intro that fades in is not a build', () => {
  const song = makeBuildSong({ introBars: 12, buildBars: 2, dropBars: 2, rampBars: 0.01, fadeIn: 9 });
  const { rows } = run(song.samples.subarray(0, Math.round(10 * RATE)));
  assert.equal(rows.filter((r) => r.moment === 'build').length, 0, 'no build in the first 10 s');
});

slow('a long build with no bass gap ends in a drop found on time, and the build ends with it', () => {
  const song = makeBuildSong();
  const { rows, drops } = run(song.samples);
  assert.equal(drops.length, 1);
  assert.equal(drops[0].size, 'big', 'a drop after a real build is big');
  assert.ok(Math.abs(drops[0].time - song.dropAt) <= 0.4, `drop at ${drops[0].time}, real ${song.dropAt}`);
  const heard = rows.find((r) => r.time >= drops[0].time + 0.5);
  assert.equal(heard.moment, 'drop');
  assert.ok(span(rows, 'build').to <= song.dropAt + 0.5, 'build does not run past the drop');
});

slow('a build whose rise stops is released after 2 bars, back to groove and not a drop', () => {
  const song = makeBuildSong({ buildBars: 8, rampBars: 3, dropBars: 14, holdRiser: true, riserGain: 0.3 });
  const { rows, drops } = run(song.samples);
  const build = span(rows, 'build');
  assert.ok(build, 'a build was sensed');
  const rampEnd = song.buildStart + 3 * song.bar;
  assert.ok(build.to <= rampEnd + 2 * song.bar + 10, `build ends at ${build.to}; the rise stopped at ${rampEnd}`);
  assert.equal(drops.length, 0, 'no drop');
  const after = rows.filter((r) => r.time > build.to + 3);
  assert.ok(after.every((r) => r.moment !== 'drop' && r.moment !== 'build'), 'groove or calm afterwards');
});

slow('a build that keeps rising is released after 16 bars or 30 s with no drop', () => {
  const song = makeBuildSong({ introBars: 6, buildBars: 28, rampBars: 28, dropBars: 2, holdRiser: true });
  const { rows, drops } = run(song.samples);
  const build = span(rows, 'build');
  assert.ok(build);
  assert.ok(build.to - build.from <= 31.5, `build lasted ${build.to - build.from} s`);
  assert.equal(drops.length, 0);
});
