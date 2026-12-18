import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeTag, scoreGenres } from '../genres.js';
import { tags } from './helpers.js';

const top = (scores) => Object.entries(scores).sort((a, b) => b[1] - a[1])[0];

test('spellings of one genre score the same', () => {
  const same = (a, b) => assert.deepEqual(scoreGenres({ song: tags([a, 3]) }).scores, scoreGenres({ song: tags([b, 3]) }).scores);
  same('hip-hop', 'hip hop');
  same('Hip Hop', 'hiphop');
  same('r&b', 'rnb');
  same('drum and bass', 'drum & bass');
  same('drum and bass', "drum'n'bass");
  assert.equal(normalizeTag('R&B'), 'rnb');
});

test('hip-hop and hip hop add up as one tag', () => {
  const split = scoreGenres({ song: tags(['hip-hop', 1], ['hip hop', 2]) }).scores.drums;
  const joined = scoreGenres({ song: tags(['hip hop', 3]) }).scores.drums;
  assert.ok(Math.abs(split - joined) < 1e-9);
});

test('substyles go to their family', () => {
  assert.equal(top(scoreGenres({ song: tags(['melodic techno', 3]) }).scores)[0], 'club');
  assert.equal(top(scoreGenres({ song: tags(['punjabi trap', 3]) }).scores)[0], 'drums');
  assert.equal(top(scoreGenres({ song: tags(['progressive house', 3]) }).scores)[0], 'club');
  assert.equal(top(scoreGenres({ song: tags(['electronic rock', 3]) }).scores)[0], 'concert');
});

test('language, country and mood tags count for nothing', () => {
  const r = scoreGenres({ artist: tags(['punjabi', 9], ['indian', 9], ['bollywood', 9]), song: tags(['happy', 9], ['sad', 9], ['party', 9], ['romantic', 9]) });
  assert.deepEqual(Object.values(r.scores), [0, 0, 0, 0, 0]);
  assert.equal(r.best, null);
});

test('best names the strongest tag', () => {
  const r = scoreGenres({ artist: tags(['bhangra', 6], ['punjabi', 2]), song: tags(['electronic', 1]) });
  assert.equal(r.best, 'bhangra');
  assert.equal(r.top.drums, 'bhangra');
  assert.equal(r.top.flow, null);
});

test('tags with more votes count more, and an artist counts less than the song', () => {
  const few = scoreGenres({ song: tags(['house', 1]) }).scores.club;
  const many = scoreGenres({ song: tags(['house', 20]) }).scores.club;
  assert.ok(many > few);
  assert.ok(scoreGenres({ artist: tags(['house', 5]) }).scores.club < scoreGenres({ song: tags(['house', 5]) }).scores.club);
});

test('scores stay between 0 and 1 and many weak tags cannot pile up', () => {
  const lots = scoreGenres({ song: tags(...Array.from({ length: 80 }, () => ['house', 1000])) });
  for (const v of Object.values(lots.scores)) assert.ok(v >= 0 && v <= 1);
});

test('odd input is safe', () => {
  for (const bad of [undefined, null, {}, { song: 'x' }, { song: [null, 5, {}, { name: 7 }, { name: 'x'.repeat(500) }] }, { artist: [{ name: 'house', count: -4 }] }]) {
    const r = scoreGenres(bad);
    for (const v of Object.values(r.scores)) assert.ok(Number.isFinite(v));
  }
  assert.ok(scoreGenres({ artist: [{ name: 'house' }] }).scores.club > 0);
});
