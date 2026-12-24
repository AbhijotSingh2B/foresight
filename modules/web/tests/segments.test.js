import test from 'node:test';
import assert from 'node:assert/strict';
import { segmentProblem, segmentSummary, withAdded, withMoved } from '../setup/lights/segments.js';

const seg = (start, length) => ({ name: '', place: '', start, length, reverse: false });

test('a good list has no problem and each wrong one says why', () => {
  assert.equal(segmentProblem([seg(0, 10), seg(10, 20)], 30), '');
  assert.match(segmentProblem([seg(25, 10)], 30), /past the last LED/);
  assert.match(segmentProblem([seg(0, 10), seg(5, 10)], 30), /shares LED 5 with segment 1/);
  assert.match(segmentProblem([seg(0, 0)], 30), /length at least 1/);
  assert.match(segmentProblem([seg(1.5, 3)], 30), /whole numbers/);
  assert.match(segmentProblem(Array.from({ length: 17 }, (_, i) => seg(i, 1)), 30), /At most 16/);
});

test('a new segment starts after the last used LED, or at the start when the strip is full', () => {
  assert.deepEqual(withAdded([], 30)[0], { name: '', place: '', start: 0, length: 10, reverse: false });
  assert.equal(withAdded([seg(0, 10)], 30)[1].start, 10);
  assert.equal(withAdded([seg(0, 25)], 30)[1].length, 5);
  assert.equal(withAdded([seg(0, 30)], 30)[1].start, 0);
});

test('moving a segment swaps it with its neighbour and stops at the ends', () => {
  const list = [seg(0, 1), seg(1, 1), seg(2, 1)];
  assert.deepEqual(withMoved(list, 0, 1).map((s) => s.start), [1, 0, 2]);
  assert.equal(withMoved(list, 0, -1), list);
  assert.equal(withMoved(list, 2, 1), list);
});

test('the summary says how long the show line is and how many LEDs stay dark', () => {
  assert.equal(segmentSummary({ list: [], ledCount: 30, showCount: 30 }), 'One plain strip of 30 LEDs.');
  assert.match(segmentSummary({ list: [seg(0, 20)], ledCount: 30, showCount: 20 }), /20 LEDs.*10 of the strip's 30 LEDs stay dark/);
  assert.equal(segmentSummary(null), '');
});

import { readNote } from '../setup/lights/segments.js';

test('the read note says what was filled, what was skipped or why it failed', () => {
  assert.equal(readNote(null), '');
  assert.equal(readNote({ busy: true }), 'Reading the ESP32...');
  assert.equal(readNote({ busy: false, at: 5, error: 'The ESP32 is not connected' }), 'Could not read the ESP32: The ESP32 is not connected.');
  assert.match(readNote({ busy: false, at: 5, source: 'segments', skipped: [] }), /own segments.*order and placement yourself/);
  assert.match(readNote({ busy: false, at: 5, source: 'outputs', skipped: ['a', 'b'] }), /LED outputs\. Skipped 2: a; b\./);
  assert.match(readNote({ busy: false, at: 5, source: 'none', skipped: [] }), /one plain strip/);
  assert.equal(readNote({ busy: false, at: 0, error: '' }), '');
});
