import assert from 'node:assert/strict';
import { test } from 'node:test';
import { METRES, PER_METRE, cleanPreviewStrip, previewCount, previewMilliamps } from '../preview-strip.js';
import { dimToFit } from '../power.js';
import { loadStore } from '../settings.js';
import { FlashLimiter, FLASH_LIMITS } from '../../show/index.js';
import { Observer } from '../../show/tests/fake-systems.js';

test('the choices are 30/60/96/144 per metre and 1 to 5 metres, defaulting to 30 and 1 m', () => {
  assert.deepEqual(PER_METRE, [30, 60, 96, 144]);
  assert.deepEqual(METRES, [1, 2, 3, 4, 5]);
  assert.deepEqual(cleanPreviewStrip(undefined), { perMetre: 30, metres: 1 });
  assert.deepEqual(cleanPreviewStrip({ perMetre: 99, metres: 2 }), { perMetre: 30, metres: 2 });
  assert.equal(previewCount({ perMetre: 144, metres: 5 }), 720);
});

test('the supply assumed for a preview strip grows with it, so a long one is as bright as a short one', () => {
  assert.equal(previewMilliamps(30, 850), 850);
  assert.equal(previewMilliamps(12, 850), 850);
  const share = (count) => dimToFit(120 + count * 41, previewMilliamps(count, 850), count); // every LED well lit
  for (const count of [60, 144, 720]) assert.ok(share(count) >= share(30), `${count} LEDs: ${share(count)} against ${share(30)}`);
});

test('saved settings are cleaned on load', () => {
  const store = loadStore('Z:/does/not/exist.json');
  assert.deepEqual(store.data.previewStrip, { perMetre: 30, metres: 1 });
});

test('the flash limiter still holds every quarter at preview strip sizes', () => {
  const limit = FLASH_LIMITS.full;
  for (const count of [30, 60, 96, 144, 288, 432, 576, 720]) {
    const limiter = new FlashLimiter();
    const seen = new Observer(); // counts flashes on its own, per whole strip and per quarter
    for (let f = 0; f < 800; f++) {
      const t = 5 + f * 0.0125;
      const rgb = new Float32Array(count * 3);
      const first = Math.floor(f / 2) % 2 === 0;
      for (let i = 0; i < count; i++) if (i < count / 2 === first) rgb.fill(1, i * 3, i * 3 + 3);
      limiter.limit(rgb, rgb.length, t, limit, { zones: true });
      seen.add(t, rgb);
    }
    assert.deepEqual(seen.worst(limit), [0, 0, 0, 0, 0], `${count} LEDs`);
  }
});
