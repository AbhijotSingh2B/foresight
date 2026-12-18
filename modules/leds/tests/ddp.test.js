import test from 'node:test';
import assert from 'node:assert/strict';
import { DdpEncoder } from '../index.js';

function ramp(count, channels) {
  const bytes = new Uint8Array(count * channels);
  for (let i = 0; i < bytes.length; i++) bytes[i] = (i * 7 + 3) & 0xff;
  return bytes;
}

test('one small RGB frame: header bytes are exact', () => {
  const packets = new DdpEncoder().packets(Uint8Array.of(1, 2, 3, 4, 5, 6), 3);
  assert.equal(packets.length, 1);
  assert.deepEqual([...packets[0]], [0x41, 1, 0x0b, 1, 0, 0, 0, 0, 0, 6, 1, 2, 3, 4, 5, 6]);
});

test('RGBW frames use type 0x1b', () => {
  const [packet] = new DdpEncoder().packets(Uint8Array.of(1, 2, 3, 4), 4);
  assert.equal(packet[2], 0x1b);
});

for (const [count, channels] of [[481, 3], [1000, 3], [481, 4], [1000, 4]]) {
  test(`${count} LEDs x ${channels} channels split into whole LEDs`, () => {
    const bytes = ramp(count, channels);
    const packets = new DdpEncoder().packets(bytes, channels);
    const total = count * channels;
    const sizes = [];
    for (let left = total; left > 0; left -= 1440) sizes.push(Math.min(1440, left));
    assert.deepEqual(packets.map((p) => p.length - 10), sizes);
    let offset = 0;
    packets.forEach((packet, index) => {
      const view = new DataView(packet.buffer);
      const last = index === packets.length - 1;
      assert.equal(packet[0], last ? 0x41 : 0x40);
      assert.equal(packet[1], (index % 15) + 1);
      assert.equal(view.getUint32(4), offset);
      assert.equal(view.getUint16(8), packet.length - 10);
      assert.equal((packet.length - 10) % channels, 0);
      assert.deepEqual(packet.subarray(10), bytes.subarray(offset, offset + packet.length - 10));
      offset += packet.length - 10;
    });
    assert.equal(offset, total);
  });
}

test('sequence runs 1..15 and wraps, never 0', () => {
  const encoder = new DdpEncoder();
  const seen = [];
  for (let i = 0; i < 31; i++) seen.push(encoder.packets(Uint8Array.of(0, 0, 0), 3)[0][1]);
  assert.equal(Math.min(...seen), 1);
  assert.equal(Math.max(...seen), 15);
  assert.deepEqual(seen.slice(14, 17), [15, 1, 2]);
});

test('empty input gives no packets', () => {
  assert.deepEqual(new DdpEncoder().packets(new Uint8Array(0), 3), []);
});
