import test from 'node:test';
import assert from 'node:assert/strict';
import { FLASH_LIMITS, FlashLimiter } from '../index.js';
import { flashTimes, seededRandom, worstWindow } from './helpers.js';

const PARTS = [{ from: 0, to: 10 }, { from: 10, to: 25 }, { from: 25, to: 40 }];
const COUNT = 40;

function mean(rgb, from, to) {
  let sum = 0;
  for (let i = from * 3; i < to * 3; i++) sum += rgb[i];
  return sum / ((to - from) * 3);
}

// Each segment flashes on its own beat while the others stay dim, so the whole strip alone would never notice.
function run(limit, { parts, zones = false, seed = 5, frames = 2400 }) {
  const random = seededRandom(seed);
  const limiter = new FlashLimiter();
  if (parts) limiter.setParts(parts);
  const regions = [{ from: 0, to: COUNT }, ...PARTS];
  if (zones) for (let z = 0; z < 4; z++) regions.push({ from: Math.floor((z * COUNT) / 4), to: Math.floor(((z + 1) * COUNT) / 4) });
  const times = [];
  const means = regions.map(() => []);
  let t = 3;
  for (let f = 0; f < frames; f++) {
    t += 0.0125;
    const rgb = new Float32Array(COUNT * 3);
    PARTS.forEach((part, p) => {
      const on = Math.floor(t * (6 + p * 4)) % 2 === 0;
      const level = on ? (random() < 0.9 ? 1 : 0.4) : 0.05;
      rgb.fill(level, part.from * 3, part.to * 3);
    });
    limiter.limit(rgb, rgb.length, t, limit, { zones });
    for (const v of rgb) assert.ok(v >= 0 && v <= 1);
    times.push(t);
    regions.forEach((r, i) => means[i].push(mean(rgb, r.from, r.to)));
  }
  return regions.map((_, i) => worstWindow(flashTimes(times, means[i]), () => limit));
}

test('with segments, the whole strip and every segment stay within the flash limit', () => {
  for (const [mode, limit] of Object.entries(FLASH_LIMITS)) {
    for (const seed of [1, 2, 3]) {
      assert.deepEqual(run(limit, { parts: PARTS, seed }), [0, 0, 0, 0], `${mode} seed ${seed}`);
    }
  }
});

test('with segments and a zoned system, the quarters are held too', () => {
  for (const [mode, limit] of Object.entries(FLASH_LIMITS)) {
    assert.deepEqual(run(limit, { parts: PARTS, zones: true, seed: 9 }), [0, 0, 0, 0, 0, 0, 0, 0], mode);
  }
});

test('without segments the same picture breaks a segment limit (the check can fail)', () => {
  const worst = run(FLASH_LIMITS.full, { parts: null });
  assert.ok(worst.slice(1).some((n) => n > 0), 'a segment flashes more than the limit when it is not limited');
});

test('setParts(null) and short strips go back to the plain limiter', () => {
  const limiter = new FlashLimiter();
  limiter.setParts(PARTS);
  limiter.setParts(null);
  const rgb = new Float32Array(30).fill(0.5);
  assert.equal(limiter.limit(rgb, 30, 1, 10, { zones: false }), 1);
});
