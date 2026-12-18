import test from 'node:test';
import assert from 'node:assert/strict';
import { DdpEncoder, Simulator, encode, fade } from '../index.js';

function solid(count, channels, color) {
  const bytes = new Uint8Array(count * channels);
  for (let i = 0; i < count; i++) bytes.set(color, i * channels);
  return new DdpEncoder().packets(bytes, channels);
}

const strip = (extra = {}) => ({ count: 30, typeId: 'ws2812b', brightness: 255, maxMilliamps: 850, milliampsPerLed: 55, ...extra });

test('fade matches WLED 16.0.1 color_fade, worked by hand', () => {
  assert.deepEqual(fade([255, 9, 0, 0], 255), [255, 9, 0, 0]);
  assert.deepEqual(fade([200, 9, 0, 5], 0), [0, 0, 0, 0]);
  assert.deepEqual(fade([40, 0, 0, 0], 128), [21, 0, 0, 0]);
  assert.deepEqual(fade([3, 2, 1, 0], 128), [1, 1, 0, 0]);
  assert.deepEqual(fade([200, 1, 0, 1], 1), [1, 0, 0, 1]);
});

test('very dim colours draw what the real ESP32 reported', () => {
  const sim = new Simulator({ count: 30, typeId: 'ws2812b', brightness: 128, maxMilliamps: 850, milliampsPerLed: 55 });
  const bytes = new Uint8Array(90).map((_, i) => 3 - (i % 3));
  assert.equal(sim.receive(new DdpEncoder().packets(bytes, 3)).milliamps, 154);
});

test('small current, no limit: 30 LEDs of (40,0,0) at brightness 128', () => {
  const sim = new Simulator(strip({ brightness: 128 }));
  const result = sim.receive(solid(30, 3, [40, 0, 0]));
  // each red is 21; (30*21*55)/765 = 45 (floor), 30 mA standby, 120 mA for the ESP
  assert.equal(result.milliamps, 195);
  assert.equal(result.limited, 0);
  assert.deepEqual([...result.rgb.subarray(0, 3)], [21, 0, 0]);
});

test('full white over the limit is dimmed: 850 mA limit, 120 mA kept for the ESP', () => {
  const result = new Simulator(strip()).receive(solid(30, 3, [255, 255, 255]));
  // 22950 * 55 / 765 = 1650, +30 = 1680 mA; budget 730 (+120 reported = 850); (730*255)/1680 = 110, +1 = 111
  assert.equal(result.milliamps, 850);
  assert.deepEqual([...result.rgb.subarray(0, 3)], [111, 111, 111]);
  assert.equal(result.limited, 1 - 111 / 255);
});

test('limit lower than the standby draw gives minimum brightness', () => {
  const result = new Simulator(strip({ maxMilliamps: 140 })).receive(solid(30, 3, [255, 255, 255]));
  assert.equal(result.milliamps, 150);
  assert.deepEqual([...result.rgb.subarray(0, 3)], [1, 1, 1]);
  assert.ok(result.limited > 0.99);
});

test('no limit when maxMilliamps is 0', () => {
  const result = new Simulator(strip({ maxMilliamps: 0 })).receive(solid(30, 3, [255, 255, 255]));
  assert.equal(result.milliamps, 1800);
  assert.equal(result.limited, 0);
});

test('LED current 0 turns the estimate off', () => {
  const result = new Simulator(strip({ milliampsPerLed: 0 })).receive(solid(30, 3, [255, 255, 255]));
  assert.equal(result.milliamps, 0);
  assert.equal(result.rgb[0], 255);
});

test('RGBW current uses four channels: 10 LEDs of white at full', () => {
  const sim = new Simulator({ count: 10, typeId: 'sk6812rgbw', brightness: 255, maxMilliamps: 850, milliampsPerLed: 55 });
  const result = sim.receive(solid(10, 4, [0, 0, 0, 255]));
  // 2550 * 55 / 1020 = 137 (floor), +10 standby, +120 ESP
  assert.equal(result.milliamps, 267);
  assert.equal(result.white[0], 255);
});

test('RGB data sent to an RGBW strip gets automatic white', () => {
  const sim = new Simulator({ count: 2, typeId: 'sk6812rgbw', brightness: 255, maxMilliamps: 0, milliampsPerLed: 55 });
  const result = sim.receive(solid(2, 3, [200, 100, 50]));
  assert.deepEqual([...result.rgb.subarray(0, 3)], [200, 100, 50]);
  assert.equal(result.white[0], 50);
});

test('packets are parsed like handleDDPPacket', () => {
  const sim = new Simulator(strip({ count: 4, maxMilliamps: 0 }));
  const good = solid(4, 3, [9, 8, 7])[0];
  const query = Uint8Array.from(good);
  query[0] |= 0x02;
  query[10] = 99;
  const control = Uint8Array.from(good);
  control[3] = 246;
  control[10] = 99;
  const truncated = good.subarray(0, 14);
  const result = sim.receive([query, control, truncated, good]);
  assert.deepEqual([...result.rgb.subarray(0, 3)], [9, 8, 7]);
});

test('later packets of a frame land at their offset', () => {
  const bytes = new Uint8Array(481 * 3).fill(10);
  bytes.set([1, 2, 3], 480 * 3);
  const packets = new DdpEncoder().packets(bytes, 3);
  const shown = new Simulator(strip({ count: 481, maxMilliamps: 0 })).receive(packets);
  assert.deepEqual([...shown.rgb.subarray(0, 3)], [10, 10, 10]);
  assert.deepEqual([...shown.rgb.subarray(480 * 3)], [1, 2, 3]);
});

test('once a push has been seen, packets without push wait for the next one', () => {
  const sim = new Simulator(strip({ count: 481, maxMilliamps: 0 }));
  const bytes = new Uint8Array(481 * 3).fill(10);
  sim.receive(new DdpEncoder().packets(bytes, 3));
  bytes.fill(50);
  const [early, last] = new DdpEncoder().packets(bytes, 3);
  assert.equal(sim.receive([early]).rgb[0], 10);
  assert.equal(sim.receive([last]).rgb[0], 50);
});

test('encode -> packets -> simulator returns what was sent (RGB, 481 LEDs)', () => {
  const count = 481;
  const rgb = new Float32Array(count * 3);
  for (let i = 0; i < rgb.length; i++) rgb[i] = ((i * 37) % 101) / 100;
  const sent = encode({ rgb, strobe: 0 }, 'ws2812b');
  const sim = new Simulator({ count, typeId: 'ws2812b', brightness: 255, maxMilliamps: 0, milliampsPerLed: 55 });
  const shown = sim.receive(new DdpEncoder().packets(sent, 3));
  assert.deepEqual(shown.rgb, sent);
});

test('encode -> packets -> simulator returns what was sent (RGBW, 1000 LEDs)', () => {
  const count = 1000;
  const rgb = new Float32Array(count * 3);
  for (let i = 0; i < rgb.length; i++) rgb[i] = ((i * 53) % 97) / 96;
  const sent = encode({ rgb, strobe: 0 }, 'sk6812rgbw');
  const sim = new Simulator({ count, typeId: 'sk6812rgbw', brightness: 255, maxMilliamps: 0, milliampsPerLed: 55 });
  const shown = sim.receive(new DdpEncoder().packets(sent, 4));
  for (let i = 0; i < count; i++) {
    assert.deepEqual([...shown.rgb.subarray(i * 3, i * 3 + 3), shown.white[i]], [...sent.subarray(i * 4, i * 4 + 4)]);
  }
});

test('fps comes from the injected clock, capped by the data rate', () => {
  let now = 0;
  const sim = new Simulator(strip({ count: 1000, now: () => now }));
  const packets = solid(1000, 3, [1, 1, 1]);
  let result;
  for (let i = 0; i < 11; i++) {
    now = i * 25;
    result = sim.receive(packets);
  }
  // 1000 LEDs * 30 us + 300 us reset = 30.3 ms per frame: 33 fps at most, 40 sent
  assert.ok(Math.abs(result.fps - 1e6 / 30300) < 1e-9);
  const slow = new Simulator(strip({ now: () => now }));
  const few = solid(30, 3, [1, 1, 1]);
  for (let i = 0; i < 11; i++) {
    now = i * 100;
    result = slow.receive(few);
  }
  assert.ok(Math.abs(result.fps - 10) < 1e-9);
  now += 5000;
  assert.equal(slow.receive([]).fps, 0);
});

test('configure changes brightness and re-renders', () => {
  const sim = new Simulator(strip({ maxMilliamps: 0 }));
  sim.receive(solid(30, 3, [200, 0, 0]));
  assert.equal(sim.configure({ brightness: 128 }).rgb[0], fade([200, 0, 0, 0], 128)[0]);
});
