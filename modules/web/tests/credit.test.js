import test from 'node:test';
import assert from 'node:assert/strict';
import { creditFor } from '../player/credit.js';

test('the credit under a looked-up cover: Apple gets its badge; only the two known sites are linked', () => {
  const art = '/art/0123456789abcdef';
  const link = 'https://music.apple.com/in/album/x/1?i=2';
  assert.deepEqual(creditFor({ art, cover: { source: 'itunes', link } }), { href: link, badge: true, note: 'Cover: iTunes lookup' });
  const group = 'https://musicbrainz.org/release-group/1';
  assert.deepEqual(creditFor({ art, cover: { source: 'coverart', link: group } }), { href: group, badge: false, note: 'Cover: Cover Art Archive' });
  for (const song of [null, { art }, { art, cover: { source: 'itunes', link: 'javascript:alert(1)' } }, { art, cover: { source: 'itunes', link: 'https://example.com/' } }]) {
    assert.equal(creditFor(song), null);
  }
});
