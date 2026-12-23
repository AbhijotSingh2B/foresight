import test from 'node:test';
import assert from 'node:assert/strict';
import { segmentsFromWled } from '../segments.js';

const seg = (start, stop, extra = {}) => ({ id: 0, start, stop, ...extra });
const out = (start, len, rev = false) => ({ start, len, rev, type: 22 });

test('WLED segments become ours, with names and direction', () => {
  const state = { seg: [seg(0, 10, { n: 'Left wall' }), seg(10, 30, { rev: true })] };
  const got = segmentsFromWled(state, null, 60);
  assert.equal(got.source, 'segments');
  assert.deepEqual(got.list, [{ name: 'Left wall', place: '', start: 0, length: 10, reverse: false }, { name: '', place: '', start: 10, length: 20, reverse: true }]);
  assert.deepEqual(got.skipped, []);
});

test('overlapping WLED segments are skipped and said so', () => {
  const got = segmentsFromWled({ seg: [seg(0, 20), seg(10, 30), seg(30, 40)] }, null, 60);
  assert.deepEqual(got.list.map((s) => [s.start, s.length]), [[0, 20], [30, 10]]);
  assert.equal(got.skipped.length, 1);
  assert.match(got.skipped[0], /LED 10.*overlaps/);
});

test('one segment over the whole strip says nothing, so the outputs are used when there are several', () => {
  const state = { seg: [seg(0, 60)] };
  const cfg = { hw: { led: { ins: [out(0, 30), out(30, 30, true)] } } };
  const got = segmentsFromWled(state, cfg, 60);
  assert.equal(got.source, 'outputs');
  assert.deepEqual(got.list.map((s) => [s.start, s.length, s.reverse]), [[0, 30, false], [30, 30, true]]);
});

test('a plain WLED gives no segments', () => {
  assert.deepEqual(segmentsFromWled({ seg: [seg(0, 60)] }, { hw: { led: { ins: [out(0, 60)] } } }, 60), { list: [], source: 'none', skipped: [] });
  assert.deepEqual(segmentsFromWled({}, {}, 60), { list: [], source: 'none', skipped: [] });
  assert.deepEqual(segmentsFromWled(null, null, 60), { list: [], source: 'none', skipped: [] });
});

test('unused, out of range and malformed entries are ignored, long names are shortened', () => {
  const state = { seg: [seg(5, 5), seg(70, 80), { start: 'x', stop: 9 }, seg(50, 90, { n: 'x'.repeat(60) })] };
  const got = segmentsFromWled(state, null, 60);
  assert.deepEqual(got.list.map((s) => [s.start, s.length]), [[50, 10]]);
  assert.equal(got.list[0].name.length, 24);
});

test('no more than 16 segments are taken', () => {
  const state = { seg: Array.from({ length: 20 }, (_, i) => seg(i * 2, i * 2 + 1)) };
  const got = segmentsFromWled(state, null, 60);
  assert.equal(got.list.length, 16);
  assert.equal(got.skipped.length, 4);
});
