import test from 'node:test';
import assert from 'node:assert/strict';
import { encode } from '../index.js';

const frame = (values, strobe = 0) => ({ rgb: Float32Array.from(values), strobe });

test('RGB: linear light maps straight to bytes, no gamma', () => {
  assert.deepEqual([...encode(frame([1, 0.5, 0]), 'ws2812b')], [255, 128, 0]);
});

test('values outside 0..1 are clamped', () => {
  assert.deepEqual([...encode(frame([2, -1, 1]), 'sk6812')], [255, 0, 255]);
});

test('RGBW: the common part of r,g,b moves to white', () => {
  assert.deepEqual([...encode(frame([1, 0.5, 0.5]), 'sk6812rgbw')], [128, 0, 0, 128]);
  assert.deepEqual([...encode(frame([1, 1, 1]), 'sk6812rgbw')], [0, 0, 0, 255]);
  assert.deepEqual([...encode(frame([1, 0, 0]), 'sk6812rgbw')], [255, 0, 0, 0]);
});

test('RGBW strobe: white is driven fully, RGB only when whiteAndRgb', () => {
  const strobing = frame([1, 1, 1], 1);
  assert.deepEqual([...encode(strobing, 'sk6812rgbw')], [0, 0, 0, 255]);
  assert.deepEqual([...encode(strobing, 'sk6812rgbw', { whiteAndRgb: true })], [255, 255, 255, 255]);
});

test('whiteAndRgb changes nothing outside strobes', () => {
  const calm = frame([1, 0.5, 0.5]);
  assert.deepEqual(encode(calm, 'sk6812rgbw', { whiteAndRgb: true }), encode(calm, 'sk6812rgbw'));
});

test('dim colours do not vanish or lose their hue', () => {
  const dim = encode(frame([0.4 / 255, 0, 0]), 'ws2812b');
  assert.deepEqual([...dim], [1, 0, 0]);
  const warm = encode(frame([1.4 / 255, 0.6 / 255, 0]), 'ws2812b');
  assert.deepEqual([...warm], [2, 1, 0]);
  assert.deepEqual([...encode(frame([0.1 / 255, 0, 0]), 'ws2812b')], [0, 0, 0]);
});

test('output brightness rises monotonically with input', () => {
  let last = -1;
  for (let step = 0; step <= 2000; step++) {
    const [r] = encode(frame([step / 2000 / 20, 0, 0]), 'ws2812b');
    assert.ok(r >= last);
    last = r;
  }
});

test('unknown type throws', () => {
  assert.throws(() => encode(frame([0, 0, 0]), 'nope'));
});
