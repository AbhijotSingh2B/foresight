import assert from 'node:assert/strict';
import { slow } from './slow.js';
import { FLASH_LIMITS, FlashLimiter } from '../index.js';
import { Show } from '../index.js';
import { fakeMusic, seededRandom } from './helpers.js';
import { Observer, showOf } from './fake-systems.js';

// ---- The limiter with zones

slow('opposite halves flashing in turn at 20 a second are held to the limit in every quarter', () => {
  for (const mode of Object.keys(FLASH_LIMITS)) {
    const limit = FLASH_LIMITS[mode];
    for (const count of [8, 9, 30, 32, 501]) {
      for (const zones of [false, true]) {
        const limiter = new FlashLimiter();
        const seen = new Observer();
        for (let f = 0; f < 800; f++) {
          const t = 5 + f * 0.0125;
          const rgb = new Float32Array(count * 3);
          const first = Math.floor(f / 2) % 2 === 0;
          for (let i = 0; i < count; i++) if ((i < count / 2) === first) rgb.fill(1, i * 3, i * 3 + 3);
          limiter.limit(rgb, rgb.length, t, limit, { zones });
          seen.add(t, rgb);
        }
        const worst = seen.worst(limit);
        if (zones) assert.deepEqual(worst, [0, 0, 0, 0, 0], `${mode} ${count} LEDs`);
        else assert.ok(worst[1] > 0, `without zones the halves are not held (${mode}, ${count} LEDs)`);
        assert.ok(seen.flashes(1).length > 0 || !zones, 'something still flashes');
      }
    }
  }
});

slow('the whole-strip step after the quarter step cannot break a quarter limit', () => {
  for (const mode of Object.keys(FLASH_LIMITS)) {
    const limit = FLASH_LIMITS[mode];
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      const random = seededRandom(seed * 77);
      const count = [8, 17, 32, 120][seed % 4];
      const limiter = new FlashLimiter();
      const seen = new Observer();
      let t = 0;
      for (let f = 0; f < 4000; f++) {
        t += 0.01 + random() * 0.03;
        const rgb = new Float32Array(count * 3);
        for (let i = 0; i < count; i++) {
          const z = Math.min(3, Math.floor((i * 4) / count));
          const lit = z === 0 ? 0.5 : Math.floor(t * (5 + z * 3) + z) % 2 ? (random() < 0.9 ? 1 : 0.3) : 0;
          rgb.fill(lit, i * 3, i * 3 + 3);
        }
        limiter.limit(rgb, rgb.length, t, limit, { zones: true });
        for (const v of rgb) assert.ok(v >= 0 && v <= 1);
        seen.add(t, rgb);
      }
      assert.deepEqual(seen.worst(limit), [0, 0, 0, 0, 0], `${mode} seed ${seed}`);
    }
  }
});

slow('hostile values and short strips are safe with zones, and strips under 8 LEDs use the whole strip only', () => {
  const random = seededRandom(3);
  const limiter = new FlashLimiter();
  for (let f = 0; f < 2000; f++) {
    const leds = [1, 2, 7, 8, 9][f % 5];
    const rgb = Float32Array.from({ length: leds * 3 }, () => [NaN, Infinity, -2, 3, random()][Math.floor(random() * 5)]);
    const scale = limiter.limit(rgb, rgb.length, f * 0.02, 4, { zones: true });
    assert.ok(Number.isFinite(scale) && scale > 0 && scale <= 1);
    for (const v of rgb) assert.ok(v >= 0 && v <= 1);
  }
  const small = new FlashLimiter();
  for (let f = 0; f < 200; f++) {
    const rgb = new Float32Array(21).fill(f % 2);
    small.limit(rgb, 21, f * 0.025, 3, { zones: true });
  }
  assert.equal(small.zoneLimiters.every((zone) => Number.isNaN(zone.reference)), true, 'short strips never touch quarters');
});

slow('quarters are watched even while zones are off, so a switch cannot start them with a clean slate', () => {
  for (const mode of ['off', 'soft']) {
    const limit = FLASH_LIMITS[mode];
    const limiter = new FlashLimiter();
    const seen = new Observer();
    let t = 10;
    const frame = (lit, zones) => {
      const rgb = new Float32Array(96);
      if (lit) rgb.fill(1, 0, 24);
      limiter.limit(rgb, 96, (t += 0.05), limit, { zones });
      seen.add(t, rgb);
    };
    // The first quarter flashes limit - 1 times with zones off, then zones switch on and it keeps flashing.
    for (let k = 0; k < limit - 1; k++) {
      frame(false, false);
      frame(false, false);
      frame(true, false);
      frame(true, false);
    }
    for (let k = 0; k < 6; k++) {
      frame(false, true);
      frame(false, true);
      frame(true, true);
      frame(true, true);
    }
    assert.ok(seen.flashes(1).length >= limit - 1);
    assert.equal(seen.worst(limit)[1], 0, mode);
  }
});

slow('the unlimited gate only clamps and returns 1', () => {
  const rgb = Float32Array.from([-1, 0.5, 2, NaN, Infinity]);
  assert.equal(FlashLimiter.length, 0);
  const probe = new Show({ count: 30 }).gates.concert;
  probe.free = true;
  assert.equal(probe.limit(rgb, 5, 1, 3, { zones: true }), 1);
  assert.deepEqual([...rgb], [0, 0.5, 1, 0, 1]);
});

// ---- Random switching

const OTHER_ROUNDS = [
  ['zoned systems', ['halves', 'quarters', 'lo', 'hi', 'mid']],
  ['zoned and unzoned mixed', ['halves', 'quarters', 'unzoned', 'lo', 'hi']],
];

slow('random switching keeps the whole strip and every quarter inside the limit for zoned systems', () => {
  for (const mode of Object.keys(FLASH_LIMITS)) {
    for (const [name, ids] of OTHER_ROUNDS) {
      for (const seed of [21, 22, 23]) {
        const random = seededRandom(seed);
        const show = showOf({ strobeMode: mode, system: ids[0] });
        const seen = new Observer();
        let t = 100;
        let nextSwitch = 0;
        for (let f = 0; f < 3000; f++) {
          t += 0.02 + random() * 0.012;
          if (t > nextSwitch) {
            show.update({ system: ids[Math.floor(random() * ids.length)] });
            nextSwitch = t + (random() < 0.5 ? 0.04 : 0.1 + random() * 0.8);
          }
          const roll = random();
          if (roll < 0.02) show.pad('strobe', random() < 0.5);
          else if (roll < 0.03) show.pad('burst');
          else if (roll < 0.04) show.event({ type: 'drop', time: t, strength: 1 });
          seen.add(t, show.render(t, fakeMusic({ moment: ['calm', 'groove', 'build', 'drop'][Math.floor(random() * 4)] })).rgb);
        }
        const worst = seen.worst(FLASH_LIMITS[mode]);
        assert.ok(seen.flashes(0).length + seen.flashes(1).length > 10, 'the run must really flash');
        // Quarters are limited whenever a zoned system is on show. The unzoned one flashes its quarters
        // out of step only when it is alone, as Concert and Legacy always have, so only the whole strip is held then.
        const bound = name === 'zoned systems' ? [0, 0, 0, 0, 0] : [0];
        assert.deepEqual(worst.slice(0, bound.length), bound, `${mode} ${name} seed ${seed}`);
      }
    }
  }
});
