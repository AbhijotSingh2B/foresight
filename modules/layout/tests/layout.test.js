import test from 'node:test';
import assert from 'node:assert/strict';
import { applyLayout, buildLayout, cleanSegments, validSegments } from '../index.js';

const seg = (start, length, reverse = false, name = '') => ({ name, place: '', start, length, reverse });

test('no segments is the plain strip and frames pass through untouched', () => {
  const layout = buildLayout([], 30);
  assert.equal(layout.identity, true);
  assert.equal(layout.showCount, 30);
  const frame = { rgb: new Float32Array(90), strobe: 0 };
  assert.equal(applyLayout(frame, layout), frame);
});

test('segments are joined in room order and reversed runs run backwards', () => {
  const layout = buildLayout([seg(10, 4), seg(0, 3, true)], 20);
  assert.equal(layout.showCount, 7);
  assert.deepEqual([...layout.map], [10, 11, 12, 13, 2, 1, 0]);
  assert.deepEqual(layout.parts, [{ from: 0, to: 4 }, { from: 4, to: 7 }]);
});

test('applyLayout puts show positions on their LEDs and leaves the rest dark', () => {
  const layout = buildLayout([seg(2, 2, true)], 5);
  const rgb = new Float32Array([1, 0, 0, 0, 1, 0]);
  const out = applyLayout({ rgb, strobe: 0.5, effect: 'x' }, layout);
  assert.equal(out.rgb.length, 15);
  assert.deepEqual([...out.rgb.slice(9, 12)], [1, 0, 0]);
  assert.deepEqual([...out.rgb.slice(6, 9)], [0, 1, 0]);
  assert.equal(out.rgb.slice(0, 6).every((v) => v === 0) && out.rgb.slice(12).every((v) => v === 0), true);
  assert.equal(out.strobe, 0.5);
  assert.equal(out.effect, 'x');
});

test('overlapping, out of range or malformed segments are refused', () => {
  assert.equal(validSegments([seg(0, 10), seg(5, 10)], 30), false);
  assert.equal(validSegments([seg(25, 10)], 30), false);
  assert.equal(validSegments([seg(0, 0)], 30), false);
  assert.equal(validSegments([{ start: 0, length: 5 }], 30), false);
  assert.equal(validSegments('x', 30), false);
  assert.equal(validSegments(Array.from({ length: 17 }, (_, i) => seg(i, 1)), 30), false);
  assert.equal(validSegments([seg(0, 10), seg(10, 20)], 30), true);
  assert.deepEqual(cleanSegments([seg(0, 10), seg(5, 10)], 30), []);
});

test('names are trimmed, shortened and stripped of markup characters', () => {
  const [one] = cleanSegments([{ ...seg(0, 5), name: '  <b>Left wall</b>  ', place: 'x'.repeat(60) }], 30);
  assert.equal(one.name, 'bLeft wall/b');
  assert.equal(one.place.length, 24);
});
