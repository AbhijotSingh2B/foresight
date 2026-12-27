import test from 'node:test';
import assert from 'node:assert/strict';
import { creditFor } from '../player/credit.js';

test('a looked-up cover: iTunes gets the Apple mark on it, the Cover Art Archive a note, YouTube neither', () => {
  const art = '/art/0123456789abcdef';
  const link = 'https://music.apple.com/in/album/x/1?i=2';
  assert.deepEqual(creditFor({ art, cover: { source: 'itunes', link } }), { href: link, mark: true, note: '' });
  const group = 'https://musicbrainz.org/release-group/1';
  assert.deepEqual(creditFor({ art, cover: { source: 'coverart', link: group } }), { href: group, mark: false, note: 'Cover: Cover Art Archive' });
  for (const song of [null, { art }, { art, cover: { source: 'itunes', link: 'javascript:alert(1)' } }, { art, cover: { source: 'itunes', link: 'https://example.com/' } }]) {
    assert.equal(creditFor(song), null);
  }
});

test('a YouTube cover carries no mark and no note', () => {
  assert.equal(creditFor({ art: '/art/x', cover: { source: 'youtube', link: 'https://music.youtube.com/watch?v=abcdefghij1' } }), null);
});
