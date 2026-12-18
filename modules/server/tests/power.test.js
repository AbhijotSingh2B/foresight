import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as leds from '../../leds/index.js';
import { dimToFit, effectiveLimit } from '../power.js';
import { FakeDevice, makeLoop } from './fakes.js';

test('the lower limit wins and 0 means none', () => {
  assert.equal(effectiveLimit(0, 850), 850);
  assert.equal(effectiveLimit(500, 850), 500);
  assert.equal(effectiveLimit(2000, 850), 850);
  assert.equal(effectiveLimit(500, 0), 500);
  assert.equal(effectiveLimit(0, 0), 0);
});

test('dimming fits the limit and leaves small frames alone', () => {
  assert.equal(dimToFit(400, 500, 30), 1);
  assert.equal(dimToFit(4000, 0, 30), 1);
  const scale = dimToFit(1800, 850, 30);
  assert.ok(150 + 1650 * scale <= 850 && 150 + 1650 * scale > 800);
  assert.equal(dimToFit(900, 100, 30), 0);
});

// Full white on real LED maths: the strip never needs WLED's own limiter, and Planned shows what is sent.
test('frames are dimmed before sending, for every LED type and brightness', (t) => {
  for (const typeId of Object.keys(leds.LED_TYPES)) {
    for (const brightness of [128, 255]) {
      for (const powerLimit of [0, 400]) {
        const device = new FakeDevice({ connected: true, count: 30, typeId, brightness, maxMilliamps: 850, milliampsPerLed: 55 });
        const ctx = makeLoop({ device, leds });
        t.after(() => ctx.loop.stop());
        ctx.loop.setPowerLimit(powerLimit);
        const frames = [];
        ctx.loop.on('frame', (frame) => frames.push(frame));
        const show = ctx.show();
        show.render = () => ({ rgb: new Float32Array(90).fill(1), strobe: 1, effect: 'white', strobing: true });
        ctx.feed(60);
        const { sim } = ctx.loop.state();
        const limit = powerLimit || 850;
        const label = `${typeId} ${brightness} ${powerLimit}: ${sim.milliamps} mA`;
        // An RGBW strip makes white with one LED, so it may fit without dimming.
        const fits = new leds.Simulator({ count: 30, typeId, brightness, maxMilliamps: 0, milliampsPerLed: 55 })
          .receive(new leds.DdpEncoder().packets(leds.encode({ rgb: new Float32Array(90).fill(1), strobe: 1 }, typeId), leds.LED_TYPES[typeId].channels)).milliamps <= limit;
        assert.ok(sim.milliamps <= limit, label);
        if (!fits) assert.ok(sim.milliamps > 0.85 * limit, label);
        assert.equal(sim.limited > 0.1, !fits, label);
        assert.equal(frames.at(-1).planned[0] < 255, !fits, label);
        const strip = new leds.Simulator({ count: 30, typeId, brightness, maxMilliamps: limit, milliampsPerLed: 55 });
        const bytes = leds.encode({ rgb: Float32Array.from(frames.at(-1).planned, (v) => v / 255), strobe: 0 }, typeId);
        // Rounding to whole LED steps can leave WLED a step or two, which can't be seen.
        assert.ok(strip.receive(new leds.DdpEncoder().packets(bytes, leds.LED_TYPES[typeId].channels)).limited < 0.01, label);
      }
    }
  }
});
