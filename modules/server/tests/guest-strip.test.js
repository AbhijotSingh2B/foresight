import assert from 'node:assert/strict';
import { createSocket } from 'node:dgram';
import { once } from 'node:events';
import { test } from 'node:test';
import { DdpEncoder, Simulator } from '../../leds/index.js';
import { GuestStrip } from '../guest-strip.js';

const strip = (extra = {}) => ({ count: 30, typeId: 'ws2812b', brightness: 255, maxMilliamps: 0, milliampsPerLed: 55, ...extra });
const solid = (count, color) => new DdpEncoder().packets(Uint8Array.from({ length: count * 3 }, (_, i) => color[i % 3]), 3);

test('draws lights sent over UDP from this PC', async () => {
  const guest = new GuestStrip({ Simulator, settings: () => strip(), port: 0 });
  await guest.start();
  const sender = createSocket('udp4');
  const frame = once(guest, 'frame');
  for (const packet of solid(30, [10, 20, 30])) sender.send(packet, guest.port, '127.0.0.1');
  const [rgb] = await frame;
  assert.equal(rgb.length, 90);
  assert.deepEqual([...rgb.slice(87)], [10, 20, 30]);
  sender.close();
  guest.stop();
});

test('uses the same power limit as our strip and follows its changes', () => {
  let settings = strip({ maxMilliamps: 850 });
  const guest = new GuestStrip({ Simulator, settings: () => settings });
  const frames = [];
  guest.on('frame', (rgb) => frames.push(rgb));
  for (const packet of solid(30, [255, 255, 255])) guest.receive(packet);
  const ours = new Simulator(settings).receive(solid(30, [255, 255, 255]));
  assert.deepEqual(frames[0], ours.rgb);
  settings = strip({ count: 10 });
  for (const packet of solid(30, [9, 9, 9])) guest.receive(packet);
  assert.equal(frames[1].length, 30);
});

test('a frame split over packets is drawn once, and broken packets are ignored', () => {
  const guest = new GuestStrip({ Simulator, settings: () => strip({ count: 600 }) });
  let frames = 0;
  guest.on('frame', () => frames++);
  const packets = solid(600, [1, 2, 3]);
  assert.equal(packets.length, 2);
  for (const packet of packets) guest.receive(packet);
  assert.equal(frames, 1);
  guest.receive(Buffer.alloc(0));
  guest.receive(Buffer.from([0x41, 1, 0x0b, 1, 0, 0, 0, 0, 5, 0xa0, 1, 2]));
  assert.equal(frames, 1);
});

test('is active only while lights keep arriving', () => {
  let now = 0;
  const guest = new GuestStrip({ Simulator, settings: () => strip(), now: () => now });
  assert.equal(guest.info().active, false);
  for (const packet of solid(30, [1, 1, 1])) guest.receive(packet);
  assert.equal(guest.info().active, true);
  now = 2500;
  assert.equal(guest.info().active, false);
});

test('a port already in use is logged, not fatal', async () => {
  const first = new GuestStrip({ Simulator, settings: () => strip(), port: 0 });
  await first.start();
  const lines = [];
  const second = new GuestStrip({ Simulator, settings: () => strip(), port: first.port, log: (line) => lines.push(line) });
  await second.start();
  assert.match(lines[0], /LedFx view is unavailable/);
  first.stop();
  second.stop();
});
