import assert from 'node:assert/strict';
import { Show } from '../index.js';

export const FPS = 40;

// Every strobe at full power, for the strobe tests.
export const STROBE_SETTINGS = { theme: 'sunset', brightness: 1, energy: 0.8, strobeMode: 'full', strobePower: 1, autoStrobe: true };

export function fakeMusic({ bpm = 128, moment = 'groove', build = 0, levels } = {}) {
  const period = 60 / bpm;
  return {
    levels: { bass: 0.6, low: 0.5, mid: 0.4, high: 0.3, air: 0.2, ...levels },
    moment,
    build,
    tempo: { bpm, period, confidence: 1, locked: true, beatAt: (t) => t / period },
  };
}

export function rgbMean(rgb) {
  let sum = 0;
  for (let i = 0; i < rgb.length; i++) sum += rgb[i];
  return sum / rgb.length;
}

export function seededRandom(seed) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Independent flash counter: zig-zag over the series of means with a 0.1
// threshold, then count each up-swing that follows a down-swing and starts
// below 0.8. Returns the time of the first sample where each rise reaches 0.1.
export function flashTimes(times, means) {
  const found = [];
  let direction = 0;
  let low = 0;
  let high = 0;
  for (let i = 1; i < means.length; i++) {
    const v = means[i];
    if (direction === 0) {
      if (v < means[low]) low = i;
      if (v > means[high]) high = i;
      if (v - means[low] >= 0.1) {
        direction = 1;
        high = i;
      } else if (means[high] - v >= 0.1) {
        direction = -1;
        low = i;
      }
    } else if (direction === 1) {
      if (v > means[high]) high = i;
      else if (means[high] - v >= 0.1) {
        direction = -1;
        low = i;
      }
    } else if (v < means[low]) {
      low = i;
    } else if (v - means[low] >= 0.1) {
      direction = 1;
      high = i;
      if (means[low] < 0.8) found.push(times[i]);
    }
  }
  return found;
}

export function worstWindow(flashes, limitAt) {
  let worst = 0;
  for (let i = 0; i < flashes.length; i++) {
    let count = 0;
    for (let j = 0; j <= i; j++) if (flashes[i] - flashes[j] < 1) count++;
    worst = Math.max(worst, count - limitAt(flashes[i]));
  }
  return worst;
}

export function checkFrame(frame, count) {
  assert.equal(frame.rgb.length, count * 3);
  for (const v of frame.rgb) assert.ok(Number.isFinite(v) && v >= 0 && v <= 1, `bad value ${v}`);
  assert.ok(Number.isFinite(frame.strobe) && frame.strobe >= 0 && frame.strobe <= 1);
  assert.equal(typeof frame.effect, 'string');
  assert.equal(typeof frame.strobing, 'boolean');
}

// Runs a show for each [system, effect] pair: drops, hits, a burst, a strobe, then a resize to 500 LEDs (or 3 from 500), checking every frame.
export function runMatrix(count, combos) {
  for (const [system, { id }] of combos) {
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

// Mean light in one quarter (0 to 3) of a frame's rgb.
export function quarterMean(rgb, z) {
  const leds = rgb.length / 3;
  return rgbMean(rgb.subarray(Math.floor((z * leds) / 4) * 3, Math.floor(((z + 1) * leds) / 4) * 3));
}
