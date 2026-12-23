import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as leds from '../../leds/index.js';
import { parseMessage } from '../messages.js';
import { FakeDevice, makeLoop } from './fakes.js';

const seg = (start, length, reverse = false) => ({ name: '', place: '', start, length, reverse });
const parse = (value) => parseMessage(Buffer.from(JSON.stringify(value)), {});

function strip(list) {
  const device = new FakeDevice({ connected: true, count: 30, typeId: 'ws2812b', brightness: 255, maxMilliamps: 0, milliampsPerLed: 55 });
  const ctx = makeLoop({ device, leds });
  const frames = [];
  ctx.loop.on('frame', (frame) => frames.push(frame));
  // The show draws a ramp: show position i has red = i + 1 (out of 255).
  const show = ctx.show();
  show.render = () => ({ rgb: Float32Array.from({ length: show.count * 3 }, (_, k) => (k % 3 === 0 ? (Math.floor(k / 3) + 1) / 255 : 0)), strobe: 0, effect: 'ramp', strobing: false });
  if (list) assert.equal(ctx.loop.setSegments(list), true);
  ctx.feed(60);
  return { ctx, frames, show };
}

test('without segments the show fills the whole strip, as before', () => {
  const { ctx, show } = strip(null);
  assert.equal(show.count, 30);
  assert.deepEqual(ctx.loop.state().segments, { list: [], ledCount: 30, showCount: 30, fits: true });
  ctx.loop.stop();
});

test('segments shorten the show line and place it on the real LEDs, dark elsewhere', () => {
  const { ctx, frames, show } = strip([seg(20, 3, true), seg(2, 2)]);
  assert.equal(show.count, 5);
  const red = (i) => frames.at(-1).planned[i * 3];
  // Show positions 0..4 land on LEDs 22, 21, 20, 2, 3.
  assert.deepEqual([red(22), red(21), red(20), red(2), red(3)], [1, 2, 3, 4, 5]);
  assert.equal(frames.at(-1).planned.filter((v, k) => k % 3 === 0 && v > 0).length, 5);
  assert.deepEqual(ctx.loop.state().segments.showCount, 5);
  ctx.loop.stop();
});

test('segments that do not fit the strip are refused and change nothing', () => {
  const { ctx, show } = strip(null);
  assert.equal(ctx.loop.setSegments([seg(25, 10)]), false);
  assert.equal(ctx.loop.setSegments([seg(0, 10), seg(5, 10)]), false);
  assert.equal(show.count, 30);
  assert.deepEqual(ctx.loop.state().segments.list, []);
  ctx.loop.stop();
});

test('clearing the segments gives the plain strip back', () => {
  const { ctx, show } = strip([seg(0, 5)]);
  assert.equal(show.count, 5);
  ctx.loop.setSegments([]);
  ctx.feed(60);
  assert.equal(show.count, 30);
  ctx.loop.stop();
});

test('the segments message is checked, cleaned and keeps names short', () => {
  assert.deepEqual(parse({ type: 'segments', list: [{ ...seg(0, 4), name: ' Left ', place: 'Wall' }] }), { type: 'segments', list: [{ name: 'Left', place: 'Wall', start: 0, length: 4, reverse: false }] });
  assert.deepEqual(parse({ type: 'segments', list: [] }), { type: 'segments', list: [] });
  assert.equal(parse({ type: 'segments', list: [seg(0, 5), seg(3, 5)] }), null);
  assert.equal(parse({ type: 'segments', list: [seg(0, 0)] }), null);
  assert.equal(parse({ type: 'segments', list: 'x' }), null);
  assert.equal(parse({ type: 'segments' }), null);
});
