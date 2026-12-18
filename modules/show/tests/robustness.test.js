import assert from 'node:assert/strict';
import test from 'node:test';
import { slow } from './slow.js';
import { EFFECTS, SYSTEM_IDS, Show } from '../index.js';
import { FPS, checkFrame, fakeMusic, runMatrix, seededRandom } from './helpers.js';

// Every sampled show also renders at 500 LEDs after the resize at frame 200. The full system x effect grid at 30 LEDs is matrix.test.js;
// here the very small counts and starting at 500 are sampled: each system with 'auto' and one effect that rotates with the system and the
// count, so every effect meets every small count with some system.
const sampled = (count) => SYSTEM_IDS.flatMap((name, i) => [{ id: 'auto' }, EFFECTS[(i * 2 + count) % EFFECTS.length]].map((effect) => [name, effect]));

slow('1, 2, 7 and 500 LEDs work with every system, sampled effects, strobes, pads and resizing', () => {
  for (const count of [1, 2, 7]) runMatrix(count, sampled(count));
  runMatrix(500, SYSTEM_IDS.flatMap((name) => [{ id: 'auto' }, EFFECTS[4]].map((effect) => [name, effect])));
});

test('no NaN from hostile or missing music, odd times and settings', () => {
  const random = seededRandom(99);
  const show = new Show({ count: 30 });
  const junk = () => [NaN, Infinity, -1, 5, undefined, null, 'x', random()][Math.floor(random() * 8)];
  const times = [NaN, undefined, Infinity, -5, 0];
  for (let f = 0; f < 1500; f++) {
    const music = f % 5 === 0 ? undefined : {
      levels: { bass: junk(), low: junk(), mid: junk(), high: junk(), air: junk() },
      moment: junk(),
      build: junk(),
      tempo: { bpm: junk(), period: junk(), beatAt: random() < 0.5 ? () => junk() : junk() },
    };
    if (random() < 0.1) show.event({ type: ['kick', 'hat', 'hit', 'drop', 'snare', 'zzz'][Math.floor(random() * 6)], time: junk(), strength: junk() });
    if (random() < 0.05) show.event(random() < 0.5 ? null : { type: 5 });
    if (random() < 0.05) show.update({ system: [...SYSTEM_IDS, junk()][Math.floor(random() * 7)], theme: junk(), brightness: junk(), energy: junk(), strobeMode: junk(), strobePower: junk(), autoStrobe: junk(), effect: junk() });
    if (random() < 0.05) show.dropDueIn(junk());
    if (random() < 0.05) show.pad(['strobe', 'blackout', 'burst', 'drop', 'nonsense'][Math.floor(random() * 5)], random() < 0.5);
    const time = random() < 0.1 ? times[Math.floor(random() * times.length)] : 3 + f * 0.025;
    checkFrame(show.render(time, music), 30);
  }
});

// What the club, drums and Flow tests each used to check on their own, now for every system: silence, no tempo, an unlocked or
// NaN tempo, missing or null music, NaN levels, junk events, NaN strengths and times, a burst, and a resize.
test('every system gives finite frames at 1, 2, 7 and 500 LEDs with silence, missing or hostile music, junk events and NaN times', () => {
  const unlocked = fakeMusic({ moment: 'groove' });
  unlocked.tempo.locked = false;
  const inputs = [
    undefined, null, {},
    fakeMusic({ moment: 'silence' }),
    unlocked,
    { tempo: { bpm: NaN, period: 0, locked: true, beatAt: () => NaN } },
    fakeMusic({ moment: 'drop', build: NaN, levels: { bass: NaN } }),
    { levels: { bass: NaN, mid: Infinity } },
    { ...fakeMusic(), vocals: NaN, sub: NaN, moment: 'silence' },
  ];
  for (const system of SYSTEM_IDS) {
    for (const count of [1, 2, 7, 500]) {
      const show = new Show({ count, settings: { system } });
      const random = seededRandom(count);
      for (let f = 0; f < 300; f++) {
        const t = f / FPS;
        if (f % 150 === 20) show.event({ type: 'drop', time: t, strength: 1 });
        if (f % 150 === 100) show.pad('burst', true);
        if (f % 7 === 0) show.event({ type: ['kick', 'snare', 'hat', 'clap', 'fill', 'mystery'][Math.floor(random() * 6)], time: t, strength: random() < 0.3 ? NaN : random() });
        checkFrame(show.render(f % 50 === 49 ? NaN : t, inputs[Math.floor(f / 5) % inputs.length]), count);
      }
      show.resize(count === 1 ? 500 : 1);
      checkFrame(show.render(10, fakeMusic()), count === 1 ? 500 : 1);
    }
  }
});

test('a hidden-tab style gap in time does not break anything', () => {
  const show = new Show({ count: 30 });
  show.render(1, fakeMusic());
  show.event({ type: 'drop', time: 1, strength: 1 });
  checkFrame(show.render(500, fakeMusic()), 30);
  checkFrame(show.render(500.025, fakeMusic()), 30);
});

// Timing under load is noisy, so: a long warm-up, then ten blocks of 300 frames, and the verdict is the median block (a busy moment
// spoils a block, not the result). The average is this process's CPU time; the slow-frame check uses wall time with a bound
// of a quarter of the 25 ms frame budget. The real cost is about 0.2 ms a frame.
test('render for 500 LEDs stays cheap', () => {
  const show = new Show({ count: 500 });
  const music = fakeMusic({ moment: 'groove' });
  const moments = ['calm', 'groove', 'build', 'drop'];
  const frame = (f) => {
    const t = 10 + f / FPS;
    if (f % 11 === 0) show.event({ type: 'kick', time: t, strength: 0.9 });
    if (f % 5 === 0) show.event({ type: 'hat', time: t, strength: 0.7 });
    if (f % 600 === 300) show.event({ type: 'drop', time: t, strength: 1 });
    music.moment = moments[Math.floor(f / 150) % 4];
    music.build = (f % 150) / 150;
    show.render(t, music);
  };
  for (let f = 0; f < 1000; f++) frame(f);
  const means = [];
  const p99s = [];
  for (let block = 0; block < 10; block++) {
    const costs = [];
    const cpu = process.cpuUsage();
    for (let f = 0; f < 300; f++) {
      const start = performance.now();
      frame(1000 + block * 300 + f);
      costs.push(performance.now() - start);
    }
    const spent = process.cpuUsage(cpu);
    costs.sort((x, y) => x - y);
    means.push((spent.user + spent.system) / 1000 / 300);
    p99s.push(costs[Math.floor(costs.length * 0.99)]);
  }
  const median = (list) => list.sort((x, y) => x - y)[list.length >> 1];
  assert.ok(median(means) < 1, `median average ${median(means).toFixed(3)} ms`);
  assert.ok(median(p99s) < 6, `median p99 ${median(p99s).toFixed(3)} ms`);
});
