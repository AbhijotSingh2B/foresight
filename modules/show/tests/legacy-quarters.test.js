import assert from 'node:assert/strict';
import test from 'node:test';
import { FLASH_LIMITS, Show } from '../index.js';
import { LegacyShow } from '../systems/legacy/show.js';
import { fakeMusic } from './helpers.js';
import { Observer, TEST_SYSTEMS } from './fake-systems.js';

// Fast, bright music: hats on every 16th and a kick on most beats, at 174 BPM.
function hatsAndKicks(show, seconds, seen) {
  const BPM = 174;
  const sixteenths = (t) => Math.floor((t * BPM) / 15);
  for (let f = 0; f < seconds * 40; f++) {
    const t = f / 40;
    if (sixteenths(t) !== sixteenths(t - 0.025)) show.event({ type: 'hat', strength: 1 });
    if (f % 14 === 0) show.event({ type: 'kick', strength: 1 });
    const kick = Math.exp(-(((t * BPM) / 60) % 1) * 6);
    const high = ((t * BPM) / 15) % 1 < 0.3 ? 0.8 : 0.1;
    seen.add(t, show.render(t, fakeMusic({ bpm: BPM, levels: { bass: kick, low: kick * 0.8, mid: 0.5, high, air: 0.2 } })).rgb);
  }
}

test('Legacy holds every quarter to the limit with the whole-strip shape', () => {
  for (const strobeMode of Object.keys(FLASH_LIMITS)) {
    for (const effect of ['sparkle', 'auto']) {
      const show = new Show({ count: 30, settings: { system: 'legacy', theme: 'neon', brightness: 1, energy: 1, strobePower: 1, strobeMode, effect } });
      const seen = new Observer();
      hatsAndKicks(show, 20, seen);
      assert.deepEqual(seen.worst(FLASH_LIMITS[strobeMode]), [0, 0, 0, 0, 0], `${strobeMode} ${effect}`);
    }
  }
});

test('a blend away from Legacy keeps the quarter limits', () => {
  const legacy = { id: 'legacy', name: 'legacy', create: (options) => new LegacyShow(options) };
  const show = new Show({ count: 30, systems: [legacy, ...TEST_SYSTEMS.filter(({ id }) => id === 'unzoned')], settings: { system: 'legacy' } });
  const asked = [];
  const limit = show.limiter.limit.bind(show.limiter);
  show.limiter.limit = (rgb, length, time, max, options) => {
    asked.push(options?.zones === true);
    return limit(rgb, length, time, max, options);
  };
  show.render(0, fakeMusic());
  show.update({ system: 'unzoned' });
  show.render(0.025, fakeMusic());
  assert.equal(show.blending, true);
  assert.deepEqual(asked, [true, true]);
});
