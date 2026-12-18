import assert from 'node:assert/strict';
import test from 'node:test';
import { slow } from './slow.js';
import { FLASH_LIMITS, FlashLimiter, SYSTEM_IDS, Show } from '../index.js';
import { FPS, fakeMusic, flashTimes, rgbMean, seededRandom, worstWindow } from './helpers.js';

function runLimiter(mode, makeFrame, frames, random) {
  const limiter = new FlashLimiter();
  const times = [];
  const means = [];
  let t = 0;
  for (let f = 0; f < frames; f++) {
    t += 0.005 + random() * 0.05;
    const rgb = makeFrame(f, random);
    limiter.limit(rgb, rgb.length, t, FLASH_LIMITS[mode]);
    for (const v of rgb) assert.ok(v >= 0 && v <= 1);
    times.push(t);
    means.push(rgbMean(rgb));
  }
  return { times, means };
}

const generators = {
  noise: (f, random) => Float32Array.from({ length: 90 }, () => random() * 1.5 - 0.2),
  alternating: (f) => new Float32Array(90).fill(f % 2 ? 1 : 0),
  burstyPairs: (f, random) => new Float32Array(90).fill(random() < 0.5 ? 0 : 0.3 + random() * 0.7),
  slowSteps: (f) => new Float32Array(90).fill(((f >> 1) % 8) / 8),
  hostile: (f, random) => Float32Array.from({ length: 90 }, () => [NaN, Infinity, -Infinity, 2, -3, random()][Math.floor(random() * 6)]),
};

for (const mode of Object.keys(FLASH_LIMITS)) {
  for (const [name, generator] of Object.entries(generators)) {
    test(`limiter keeps ${name} input within ${FLASH_LIMITS[mode]} flashes a second in ${mode} mode`, () => {
      for (const seed of [1, 2, 3]) {
        const { times, means } = runLimiter(mode, generator, 3000, seededRandom(seed));
        const flashes = flashTimes(times, means);
        assert.equal(worstWindow(flashes, () => FLASH_LIMITS[mode]), 0, `seed ${seed}: ${flashes.length} flashes`);
      }
    });
  }
}

test('the unlimited input really does flash far more than the limit', () => {
  const random = seededRandom(5);
  const times = [];
  const means = [];
  let t = 0;
  for (let f = 0; f < 400; f++) {
    t += 0.025;
    times.push(t);
    means.push(f % 2);
  }
  assert.ok(flashTimes(times, means).length > 150);
  assert.ok(random() >= 0);
});

test('the limiter leaves slow and bright content alone', () => {
  const limiter = new FlashLimiter();
  for (let f = 0; f < 400; f++) {
    const level = 0.5 + 0.4 * Math.sin(f / 40);
    const rgb = new Float32Array(30).fill(level);
    assert.equal(limiter.limit(rgb, 30, f * 0.025, 3), 1);
  }
  const bright = new FlashLimiter();
  for (let f = 0; f < 200; f++) {
    const rgb = new Float32Array(30).fill(f % 2 ? 1 : 0.85);
    assert.equal(bright.limit(rgb, 30, f * 0.025, 3), 1, 'swings above a 0.8 trough are not flashes');
  }
});

test('a blocked rise is held just under the 0.1 threshold above the trough', () => {
  const limiter = new FlashLimiter();
  let t = 0;
  const means = [];
  for (let f = 0; f < 40; f++) {
    const rgb = new Float32Array(30).fill(f % 2 ? 1 : 0);
    limiter.limit(rgb, 30, (t += 0.025), 3);
    means.push(rgbMean(rgb));
  }
  assert.ok(means.some((m) => m > 0.05 && m < 0.1), 'limited frames sit just under 0.1');
  assert.ok(means.filter((m) => m > 0.5).length >= 3, 'allowed flashes stay at full power');
});

slow('the limit holds for the show under pad mashing, mode changes and brightness changes', () => {
  for (const [seed, style] of [[11, 'legacy'], [12, 'legacy'], [13, 'concert'], [14, 'concert'], [15, 'drums'], [16, 'club'], [17, 'flow'], [18, 'mixed'], [19, 'mixed'], [20, 'mixed'], [21, 'mixed']]) {
    const random = seededRandom(seed);
    const show = new Show({ count: 30, settings: style === 'mixed' ? {} : { system: style } });
    const modes = Object.keys(FLASH_LIMITS);
    const times = [];
    const means = [];
    const modeAt = [];
    let t = 100;
    for (let f = 0; f < 6000; f++) {
      t += 0.02 + random() * 0.012;
      const roll = random();
      if (roll < 0.03) show.pad('strobe', random() < 0.5);
      else if (roll < 0.05) show.pad('blackout', random() < 0.5);
      else if (roll < 0.07) show.pad('burst');
      else if (roll < 0.09) show.pad('drop');
      else if (roll < 0.12) show.update({ strobeMode: modes[Math.floor(random() * 3)] });
      else if (roll < 0.15) show.update({ brightness: random(), strobePower: random(), energy: random() });
      else if (roll < 0.18) show.event({ type: 'drop', time: t, strength: 1 });
      else if (roll < 0.22) show.event({ type: 'hit', time: t, strength: random() });
      else if (roll < 0.25) show.dropDueIn(random() * 0.3);
      if (style === 'mixed' && roll > 0.98) show.update({ system: SYSTEM_IDS[Math.floor(random() * SYSTEM_IDS.length)] });
      const frame = show.render(t, fakeMusic({ moment: ['calm', 'groove', 'build', 'drop'][Math.floor(random() * 4)], build: random() }));
      times.push(t);
      means.push(rgbMean(frame.rgb));
      modeAt.push(show.settings.strobeMode);
    }
    const flashes = flashTimes(times, means);
    assert.ok(flashes.length > 20, 'the run must actually flash');
    const modeOf = new Map(times.map((time, i) => [time, modeAt[i]]));
    assert.equal(worstWindow(flashes, (time) => FLASH_LIMITS[modeOf.get(time)]), 0, `seed ${seed}`);
  }
});

test('lowering brightness cannot dodge the limit', () => {
  const show = new Show({ count: 30, settings: { strobeMode: 'soft', brightness: 1 } });
  const times = [];
  const means = [];
  for (let f = 0; f < 2000; f++) {
    const t = 50 + f / FPS;
    show.update({ brightness: f % 40 < 20 ? 1 : 0.15 });
    if (f % 7 === 0) show.pad('strobe', f % 14 === 0);
    const frame = show.render(t, fakeMusic());
    times.push(t);
    means.push(rgbMean(frame.rgb));
  }
  assert.equal(worstWindow(flashTimes(times, means), () => 4), 0);
});
