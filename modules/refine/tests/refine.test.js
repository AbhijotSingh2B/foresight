import test from 'node:test';
import { slow } from './slow.js';
import assert from 'node:assert/strict';
import { SongRecorder, refineSong, refineSongInSteps } from '../index.js';
import { makeSong, play, seeded } from './synth.js';

const OFFSET = 3.2;
const exact = (offset = OFFSET) => (time) => time + offset;

function record(song, position = exact(), options = {}) {
  const recorder = new SongRecorder();
  play(recorder, song.frames, { position, ...options });
  return recorder;
}

function assertDropsAt(map, expected, shift = OFFSET, tolerance = 0.05) {
  assert.equal(map.drops.length, expected.length, `drops ${JSON.stringify(map.drops)}`);
  expected.forEach((time, i) => {
    assert.ok(Math.abs(map.drops[i].at - (time + shift)) <= tolerance, `drop ${i} at ${map.drops[i].at}, wanted ${time + shift}`);
  });
}

const buildAndDrop = [['calm', 4], ['build', 4], ['drop', 8], ['breakdown', 4], ['build', 4], ['drop', 8], ['groove', 4]];

test('places drops on the kick onset', () => {
  const song = makeSong({ sections: buildAndDrop, lead: 0.9 });
  const map = refineSong(record(song), song.duration + OFFSET);
  assertDropsAt(map, song.dropTimes);
  assert.ok(map.drops.every((drop) => drop.strength > 0.5));
  assert.ok(Math.abs(map.coverage - song.duration / (song.duration + OFFSET)) < 0.01, `coverage ${map.coverage}`);
});

test('ranks a weaker drop below a stronger one and keeps both', () => {
  const sections = [['calm', 4], ['build', 4], ['drop', 8, { power: 1 }], ['breakdown', 4], ['build', 4], ['drop', 8, { power: 0.6 }], ['groove', 4]];
  const song = makeSong({ sections, lead: 0.7 });
  const map = refineSong(record(song), song.duration + OFFSET);
  assertDropsAt(map, song.dropTimes);
  assert.ok(map.drops[0].strength > map.drops[1].strength, JSON.stringify(map.drops));
});

test('does not report a fake-out of one beat of bass', () => {
  const sections = [['calm', 4], ['build', 4], ['drop', 8], ['breakdown', 6], ['hit', 1], ['breakdown', 4], ['build', 4], ['drop', 8]];
  const song = makeSong({ sections, lead: 0.5 });
  const map = refineSong(record(song), song.duration + OFFSET);
  assertDropsAt(map, song.dropTimes);
});

test('a steady song has no drops', () => {
  const song = makeSong({ bpm: 126, sections: [['groove', 40]], lead: 0.4 });
  const map = refineSong(record(song), song.duration + OFFSET);
  assert.deepEqual(map.drops, []);
  assert.ok(map.beats);
});

test('a quiet intro followed by the first kick counts at lower strength', () => {
  const song = makeSong({ sections: [['calm', 8], ['groove', 12]], lead: 0.2 });
  const map = refineSong(record(song), song.duration + OFFSET);
  assert.equal(map.drops.length, 1);
  assert.ok(Math.abs(map.drops[0].at - (song.plan[1].start + OFFSET)) < 0.05);
  assert.ok(map.drops[0].strength <= 0.4);
});

test('position jitter of 250 ms either way still places drops within 50 ms', () => {
  const song = makeSong({ sections: buildAndDrop, lead: 0.9 });
  const random = seeded(99);
  const jitter = () => (random() - 0.5) * 0.5;
  const noisy = record(song, (time) => time + 3.2 + jitter());
  assertDropsAt(refineSong(noisy, song.duration + OFFSET), song.dropTimes);

  const stepped = record(song, (time) => Math.round((time + 3.2) / 0.5) * 0.5);
  assertDropsAt(refineSong(stepped, song.duration + OFFSET), song.dropTimes);
});

test('seeking back and replaying replaces older data at the same position', () => {
  const song = makeSong({ sections: buildAndDrop, lead: 0.9 });
  const recorder = new SongRecorder();
  const quiet = song.frames.map((frame) => ({ ...frame, loud: 1e-5, bass: 1e-5, low: 1e-5, mid: 1e-5, high: 1e-5, air: 1e-5, kick: 0, onset: 0 }));
  const dropAt = song.dropTimes[1];
  const damaged = song.frames.map((frame, i) => (frame.time > dropAt - 6 && frame.time < dropAt + 6 ? quiet[i] : frame));
  play(recorder, damaged, { position: exact() });
  const lastAudio = song.frames.at(-1).time;
  const replayFrom = dropAt - 8;
  play(recorder, song.frames, { from: replayFrom, audioShift: lastAudio + 2 - replayFrom, position: exact() });
  const map = refineSong(recorder, song.duration + OFFSET);
  assert.ok(map);
  assert.ok(map.drops.some((drop) => Math.abs(drop.at - (dropAt + 3.2)) < 0.05), JSON.stringify(map.drops));
});

test('gaps stay unheard and nothing is reported inside them', () => {
  const song = makeSong({ sections: buildAndDrop, lead: 0.9 });
  const recorder = new SongRecorder();
  const [first, second] = song.dropTimes;
  const gapFrom = first - 12;
  const gapTo = first + 12;
  play(recorder, song.frames, { to: gapFrom, position: exact(0) });
  play(recorder, song.frames, { from: gapTo, audioShift: 500, position: exact(0) });
  const map = refineSong(recorder, song.duration);
  assert.ok(map);
  assert.ok(map.coverage < 1 && map.coverage > 0.6, `coverage ${map.coverage}`);
  assertDropsAt(map, [second], 0);
  for (const section of map.sections) {
    assert.ok(section.to <= gapFrom + 0.3 || section.from >= gapTo - 0.3, `section ${JSON.stringify(section)} in gap`);
  }
  assert.ok(map.energy.slice(Math.ceil(gapFrom + 1), Math.floor(gapTo - 1)).every((value) => value === 0));
});

test('starting halfway through a song works', () => {
  const song = makeSong({ sections: buildAndDrop, lead: 0.9 });
  const startAt = song.plan[1].start;
  const recorder = new SongRecorder();
  play(recorder, song.frames, { from: startAt, audioShift: -startAt, position: (time) => time });
  assert.ok(recorder.coverage(song.duration) > 0.6);
  assertDropsAt(refineSong(recorder, song.duration), song.dropTimes, 0);
});

test('a pause and a volume change between runs do not look like a section', () => {
  for (const factor of [0.35, 2.8]) {
    const song = makeSong({ sections: [['groove', 14], ['breakdown', 4], ['build', 4], ['drop', 8], ['groove', 4]], lead: 0, gain: (t) => (t < 20 ? 1 : factor) });
    const recorder = new SongRecorder();
    play(recorder, song.frames, { to: 20, position: exact(0) });
    play(recorder, song.frames, { from: 20, audioShift: 5, position: (time) => time });
    const map = refineSong(recorder, song.duration);
    assertDropsAt(map, song.dropTimes, 0);
    assert.ok(!map.sections.some((section) => section.from > 18 && section.from < 22), `${factor}: ${JSON.stringify(map.sections)}`);
  }
});

test('returns null when under 60% of the song was heard', () => {
  const song = makeSong({ sections: buildAndDrop, lead: 0.9 });
  const some = record(song, exact(), { to: song.duration * 0.55 });
  assert.equal(refineSong(some, song.duration + OFFSET), null);
  const enough = record(song, exact(), { to: song.duration * 0.7 });
  assert.ok(refineSong(enough, song.duration + OFFSET));
});

test('no steady tempo gives null beats', () => {
  const random = seeded(5);
  const frames = [];
  let time = 0;
  for (let i = 0; i < 94 * 60; i++) {
    time += 1 / 93.75;
    const burst = random() < 0.03 ? random() : 0;
    frames.push({ time, loud: 0.1 + burst, bass: 0.05, low: 0.03, mid: 0.05, high: 0.02, air: 0.01, onset: burst, kick: 0 });
  }
  const recorder = new SongRecorder();
  frames.forEach((frame) => recorder.add(frame, frame.time));
  const map = refineSong(recorder, 60);
  assert.equal(map.beats, null);
  assert.equal(map.bpm, null);
});

test('ignores a missing position and can be cleared', () => {
  const recorder = new SongRecorder();
  recorder.add({ time: 1, loud: 1 }, null);
  assert.equal(recorder.coverage(10), 0);
  recorder.add({ time: 1, loud: 1 }, 1);
  assert.ok(recorder.coverage(10) > 0);
  recorder.clear();
  assert.equal(recorder.coverage(10), 0);
});

function longestStepMs(makeSteps, runs = 5) {
  const best = [];
  for (let run = 0; run < runs; run++) {
    const steps = makeSteps();
    for (let i = 0, done = false; !done; i++) {
      const from = performance.now();
      done = steps.next().done;
      best[i] = Math.min(best[i] ?? Infinity, performance.now() - from);
    }
  }
  return Math.max(...best);
}

// One five-minute song serves the beat grid, the speed claim and the stepped version, so it is built and recorded once.
slow('five minutes at 174 BPM: drops, beat grid within 30 ms, refined in under a second, stepped version agrees', () => {
  const bpm = 174;
  const bars = Math.round((300 * bpm) / 240);
  const song = makeSong({ bpm, sections: [['groove', 20], ['calm', 4], ['build', 4], ['drop', 40], ['breakdown', 6], ['drop', bars - 74]], lead: 0.35 });
  assert.ok(song.duration > 280);
  const recorder = record(song);
  // Speed: CPU time of this process (a busy machine does not count against it), median of three runs, after one warm-up.
  const cpuMs = () => {
    const from = process.cpuUsage();
    refineSong(recorder, song.duration + OFFSET);
    const spent = process.cpuUsage(from);
    return (spent.user + spent.system) / 1000;
  };
  cpuMs();
  const elapsed = [cpuMs(), cpuMs(), cpuMs()].sort((x, y) => x - y)[1];
  assert.ok(elapsed < 1000, `${elapsed} ms`);
  const map = refineSong(recorder, song.duration + OFFSET);
  assertDropsAt(map, song.dropTimes);
  assert.ok(map.beats, 'beats found');
  assert.ok(Math.abs(map.bpm - bpm) < 0.1, `bpm ${map.bpm}`);
  const period = map.beats.period;
  const truth = song.beat;
  const phaseError = (k) => {
    const t = map.beats.first + k * period - song.lead - OFFSET;
    return ((((t % truth) + truth * 1.5) % truth) - truth / 2);
  };
  const beatCount = Math.floor(song.duration / period);
  assert.ok(beatCount > 800);
  const errors = Array.from({ length: beatCount }, (_, k) => phaseError(k));
  const drift = Math.max(...errors) - Math.min(...errors);
  assert.ok(drift < 0.03, `drift ${drift}`);
  assert.ok(Math.abs(errors[0]) < 0.03, `offset ${errors[0]}`);

  const steps = refineSongInSteps(recorder, song.duration + OFFSET);
  let count = 0;
  let step;
  while (!(step = steps.next()).done) count++;
  assert.ok(count > 10);
  assert.deepEqual(step.value, map);

  // The show loop runs these steps between frames. Each step's best time over a few runs leaves out a busy machine and GC.
  const longest = longestStepMs(() => refineSongInSteps(recorder, song.duration + OFFSET));
  assert.ok(longest < 30, `longest step ${longest.toFixed(1)} ms`);
});

slow('end to end through listen', async (t) => {
  let listen;
  let music;
  try {
    listen = await import('../../listen/index.js');
    // listen's test helper keeps generated music on disk between runs: generating it is most of this test's cost.
    ({ music } = await import('../../listen/tests/helpers.js'));
  } catch {
    return t.skip('listen is not ready');
  }
  if (typeof listen.Analyser !== 'function' || typeof listen.makeTrack !== 'function') return t.skip('listen is not ready');
  const track = music({ bpm: 128, rate: 44100, sections: [['groove', 3], ['breakdown', 3], ['build', 3], ['drop', 5], ['breakdown', 3], ['build', 3], ['drop', 5], ['groove', 2]] });
  const analyser = new listen.Analyser(track.rate);
  const recorder = new SongRecorder();
  analyser.onFrame = (frame) => recorder.add(frame, frame.time + 12.5);
  for (let i = 0; i < track.samples.length; i += 4410) analyser.push(track.samples.subarray(i, i + 4410));
  const map = refineSong(recorder, track.duration + 12.5);
  assert.ok(map, 'map made');
  const wanted = track.dropTimes.map((time) => time + 12.5);
  assert.equal(map.drops.length, wanted.length, JSON.stringify(map.drops));
  wanted.forEach((time, i) => assert.ok(Math.abs(map.drops[i].at - time) < 0.05, `drop ${i} ${map.drops[i].at} vs ${time}`));
  assert.ok(Math.abs(map.bpm - 128) < 0.5);
});
