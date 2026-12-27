import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseMessage } from '../messages.js';

const types = { ws2812b: {}, sk6812: {} };
const parse = (value) => parseMessage(Buffer.from(typeof value === 'string' ? value : JSON.stringify(value)), types);

test('accepts well-formed messages', () => {
  assert.deepEqual(parse({ type: 'set', settings: { brightness: 0.5, strobeMode: 'off', theme: 'neon' } }), { type: 'set', settings: { brightness: 0.5, strobeMode: 'off', theme: 'neon' } });
  assert.deepEqual(parse({ type: 'pad', pad: 'strobe', on: true }), { type: 'pad', pad: 'strobe', on: true });
  assert.deepEqual(parse({ type: 'pad', pad: 'burst' }), { type: 'pad', pad: 'burst', on: true });
  assert.deepEqual(parse({ type: 'tap', extra: 1 }), { type: 'tap' });
  assert.deepEqual(parse({ type: 'previewStrip', perMetre: 144, metres: 5 }), { type: 'previewStrip', perMetre: 144, metres: 5 });
  for (const bad of [{ perMetre: 100, metres: 1 }, { perMetre: 30, metres: 6 }, { perMetre: 30, metres: 0 }, { perMetre: '30', metres: 1 }, { perMetre: 30 }, {}]) {
    assert.equal(parse({ type: 'previewStrip', ...bad }), null, JSON.stringify(bad));
  }
  assert.deepEqual(parse({ type: 'sim', typeId: null }), { type: 'sim', typeId: null });
  assert.deepEqual(parse({ type: 'sim', typeId: 'sk6812' }), { type: 'sim', typeId: 'sk6812' });
  assert.deepEqual(parse({ type: 'powerLimit', milliamps: 500 }), { type: 'powerLimit', milliamps: 500 });
  assert.deepEqual(parse({ type: 'powerLimit', milliamps: 0 }), { type: 'powerLimit', milliamps: 0 });
  for (const milliamps of [50, 1e6, 500.5, '500', null]) assert.equal(parse({ type: 'powerLimit', milliamps }), null);
  assert.deepEqual(parse({ type: 'output', on: false }), { type: 'output', on: false });
});

test('media messages: three plain actions and a bounded seek', () => {
  for (const action of ['toggle', 'back', 'next', 'cover']) assert.deepEqual(parse({ type: 'media', action, seconds: 5 }), { type: 'media', action });
  assert.deepEqual(parse({ type: 'media', action: 'seek', seconds: 61.5 }), { type: 'media', action: 'seek', seconds: 61.5 });
  for (const m of [{ action: 'seek' }, { action: 'seek', seconds: -1 }, { action: 'seek', seconds: '5' }, { action: 'seek', seconds: 1e9 }, { action: 'stop' }, {}]) {
    assert.equal(parse({ type: 'media', ...m }), null, JSON.stringify(m));
  }
});

test('ignores bad messages', () => {
  const bad = [
    'not json', '[]', 'null', '42', '{}', { type: 'nope' }, { type: 5 },
    { type: 'set' }, { type: 'set', settings: {} }, { type: 'set', settings: [] },
    { type: 'set', settings: { brightness: 2 } },
    { type: 'set', settings: { brightness: '0.5' } },
    { type: 'set', settings: { brightness: 0.5, unknown: 1 } },
    { type: 'set', settings: { strobeMode: 'insane' } },
    { type: 'set', settings: { theme: '<script>' } },
    { type: 'set', settings: { autoStrobe: 1 } },
    { type: 'set', settings: JSON.parse('{"__proto__":{"x":1}}') },
    { type: 'pad', pad: 'strobe' }, { type: 'pad', pad: 'strobe', on: 'yes' }, { type: 'pad', pad: 'rm -rf' },
    { type: 'sim', typeId: 'toString' }, { type: 'sim', typeId: 7 }, { type: 'sim' },
    { type: 'output' }, { type: 'watch', on: 1 }, { type: 'phone', on: 'true' },
  ];
  for (const message of bad) assert.equal(parse(message), null, JSON.stringify(message));
  assert.equal(parse('{"__proto__":{"type":"tap"}}'), null);
});

test('rejects NaN and infinity written as numbers', () => {
  assert.equal(parse('{"type":"set","settings":{"brightness":1e999}}'), null);
});

test('rejects messages over 4 KB', () => {
  assert.equal(parse({ type: 'set', settings: { theme: 'neon' }, pad: 'x'.repeat(5000) }), null);
  const justUnder = { type: 'tap', note: 'x'.repeat(4000) };
  assert.deepEqual(parse(justUnder), { type: 'tap' });
});

test('airplay switch message', () => {
  assert.deepEqual(parse({ type: 'airplay', on: true }), { type: 'airplay', on: true });
  assert.equal(parse({ type: 'airplay', on: 'yes' }), null);
});
