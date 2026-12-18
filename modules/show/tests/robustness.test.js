import assert from 'node:assert/strict';
import test from 'node:test';
import { EFFECTS, SYSTEM_IDS, Show } from '../index.js';
import { FPS, fakeMusic, seededRandom } from './helpers.js';

function checkFrame(frame, count) {
  assert.equal(frame.rgb.length, count * 3);
  for (const v of frame.rgb) assert.ok(Number.isFinite(v) && v >= 0 && v <= 1, `bad value ${v}`);
  assert.ok(Number.isFinite(frame.strobe) && frame.strobe >= 0 && frame.strobe <= 1);
  assert.equal(typeof frame.effect, 'string');
  assert.equal(typeof frame.strobing, 'boolean');
}

test('1, 7, 30 and 500 LEDs work with every system and effect, strobes, pads and resizing', () => {
  for (const count of [1, 2, 7, 30, 500]) {
    for (const [system, { id }] of SYSTEM_IDS.flatMap((name) => [...EFFECTS, { id: 'auto' }].map((effect) => [name, effect]))) {
      const show = new Show({ count, settings: { effect: id, system } });
      for (let f = 0; f < 240; f++) {
        const t = 10 + f / FPS;
        if (f === 20) show.event({ type: 'drop', time: t, strength: 1 });
        if (f % 9 === 0) show.event({ type: ['kick', 'snare', 'hat', 'hit'][f % 4], time: t, strength: 0.8 });
        if (f === 150) show.pad('burst');
        if (f === 160) show.pad('strobe', true);
        if (f === 190) show.pad('strobe', false);
        if (f === 200) show.resize(count === 500 ? 3 : 500);
        checkFrame(show.render(t, fakeMusic({ moment: ['calm', 'groove', 'build', 'drop'][Math.floor(f / 60) % 4], build: f / 240 })), show.count);
      }
    }
  }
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

test('a hidden-tab style gap in time does not break anything', () => {
  const show = new Show({ count: 30 });
  show.render(1, fakeMusic());
  show.event({ type: 'drop', time: 1, strength: 1 });
  checkFrame(show.render(500, fakeMusic()), 30);
  checkFrame(show.render(500.025, fakeMusic()), 30);
});

test('render for 500 LEDs stays well under 2 ms', () => {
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
  const costs = [];
  for (let f = 1000; f < 4000; f++) {
    const start = performance.now();
    frame(f);
    costs.push(performance.now() - start);
  }
  costs.sort((a, b) => a - b);
  const average = costs.reduce((a, b) => a + b, 0) / costs.length;
  assert.ok(average < 1, `average ${average.toFixed(3)} ms`);
  assert.ok(costs[Math.floor(costs.length * 0.99)] < 2, `p99 ${costs[Math.floor(costs.length * 0.99)].toFixed(3)} ms`);
});
