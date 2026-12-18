import assert from 'node:assert/strict';
import test from 'node:test';
import { AutoSystem } from '../auto-system.js';

test('a pick lasts for its song, can be remembered and forgotten', () => {
  const saved = {};
  const memory = { get: (key) => ({ system: saved[key] ?? null }), setSystem: (key, id) => { saved[key] = id; } };
  const picker = { newSong() {}, hear() {}, setGenres() {}, update: () => ({ system: 'club', reason: 'house' }) };
  const auto = new AutoSystem({ picker, memory, ids: ['concert', 'legacy', 'drums'] });
  const play = (key) => auto.update({ key, title: key }, { time: 1 });
  assert.equal(play('a'), 'concert', 'a system that is not ready falls back');
  auto.choose('drums');
  assert.equal(play('a'), 'drums');
  assert.equal(auto.state().by, 'you');
  assert.equal(play('b'), 'concert');
  auto.choose('legacy');
  auto.remember(true);
  play('a');
  assert.equal(play('b'), 'legacy');
  assert.equal(auto.state().by, 'remembered');
  auto.remember(false);
  assert.equal(play('b'), 'concert');
  auto.choose('nonsense');
  assert.equal(auto.state().by, 'auto');
});

test('a pick or switch leaves a note with the sound features', () => {
  const picker = {
    hear() {}, newSong() {}, setGenres() {},
    update: () => ({ system: 'club', reason: 'steady club beat', changed: true, kind: 'first' }),
    explain: () => 'steady 1.00',
  };
  const auto = new AutoSystem({ picker, ids: ['club', 'concert'] });
  auto.update(null, { time: 1 });
  assert.equal(auto.pickNote, 'Auto first -> club (steady club beat): steady 1.00');
});
