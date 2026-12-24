import test from 'node:test';
import assert from 'node:assert/strict';
import { clock, transportView } from '../player/transport.js';

test('clock formats m:ss and h:mm:ss', () => {
  assert.equal(clock(0), '0:00');
  assert.equal(clock(65.9), '1:05');
  assert.equal(clock(3725), '1:02:05');
  assert.equal(clock(-3), '0:00');
  assert.equal(clock(undefined), '0:00');
});

test('transportView hides the slider for players that cannot seek, and says so', () => {
  assert.deepEqual(transportView(null), { show: false });
  const song = { elapsed: 10, duration: 200, playing: true, seekable: true };
  assert.equal(transportView(song).slider, true);
  const stuck = transportView({ ...song, seekable: false });
  assert.deepEqual([stuck.slider, stuck.note], [false, 'This player cannot seek.']);
  assert.equal(transportView({ ...song, elapsed: null }).slider, false);
  assert.equal(transportView({ ...song, clip: true }).slider, false);
  assert.equal(transportView({ ...song, playing: false }).playing, false);
  assert.equal(transportView({ ...song, canNext: false }).canNext, false);
});
