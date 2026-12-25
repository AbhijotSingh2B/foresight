import test from 'node:test';
import assert from 'node:assert/strict';
import { Waiting, changed } from '../waiting/changes.js';

const song = { key: 'a', playing: true, elapsed: 10 };
const paused = { ...song, playing: false };

test('changes made in the player itself are seen, and normal playing is not a change', () => {
  assert.equal(changed(song, { ...song, elapsed: 11 }, 1), false);
  assert.equal(changed(song, { ...song, elapsed: 12.5 }, 1), false, 'a loose position report');
  assert.equal(changed(song, { ...song, elapsed: 60 }, 1), true, 'a jump');
  assert.equal(changed(song, paused, 1), true);
  assert.equal(changed(paused, song, 1), true);
  assert.equal(changed(paused, paused, 60), false, 'paused for a minute');
  assert.equal(changed(song, { key: 'b', playing: true, elapsed: 0 }, 1), true);
  assert.equal(changed(null, song, 1), false, 'the page has just opened');
  assert.equal(changed(song, { ...song, elapsed: null }, 1), false, 'no position known');
});

test('the wait counts down once per change, and not at all in Live mode', () => {
  const waiting = new Waiting();
  waiting.press(0, 0);
  waiting.see(0, 0);
  assert.equal(waiting.view(0), null, 'Live mode');
  waiting.press(0, 3);
  assert.deepEqual(waiting.view(0), { text: 'Reaches you in 3 s', share: 0 });
  waiting.see(400, 3); // the player confirming the press
  assert.deepEqual(waiting.view(1500), { text: 'Reaches you in 2 s', share: 0.5 });
  waiting.see(1600, 3); // another change, made in the player
  assert.equal(waiting.view(1600).text, 'Reaches you in 3 s');
  assert.equal(waiting.view(4600), null);
});
