import test from 'node:test';
import assert from 'node:assert/strict';
import { isMatch, isSameSong, wantedSong } from '../match.js';
import { askLrcmux } from '../lrcmux.js';

const wanted = wantedSong({ key: 'k', title: 'Made Up Longer Song', artist: 'NACHHATAR GILL, ANOTHER SINGER', album: 'The Record', duration: 315 });
const record = (over) => ({ trackName: 'Made Up Longer Song', artistName: 'Nachattar Gill', albumName: 'The Record', duration: 315, ...over });

test('a near-spelled singer is this song when title and length agree', () => {
  assert.equal(isSameSong(record(), wanted), true);
  assert.equal(isMatch(record({ duration: 317 }), wanted), true);
});

test('it is refused for another singer, another length, another title or an unknown length', () => {
  assert.equal(isSameSong(record({ artistName: 'Kulbir Gill' }), wanted), false);
  assert.equal(isSameSong(record({ duration: 260 }), wanted), false);
  assert.equal(isSameSong(record({ duration: undefined }), wanted), false);
  assert.equal(isSameSong(record({ trackName: 'Made Up Longer Sonk' }), wanted), false);
  assert.equal(isSameSong(record(), { ...wanted, duration: null }), false);
  assert.equal(isSameSong(record({ artistName: 'Aman' }), { ...wanted, artist: 'Amar' }), false, 'short names stay strict');
});

test('a near title needs the same singer, album and length', () => {
  const near = record({ trackName: 'Made Up Longer Sng', artistName: 'Nachhatar Gill' });
  assert.equal(isSameSong(near, wanted), true);
  assert.equal(isSameSong({ ...near, albumName: 'Other Record' }, wanted), false);
  assert.equal(isSameSong(near, { ...wanted, album: '' }), false);
  assert.equal(isSameSong({ ...near, duration: 261 }, wanted), false);
  assert.equal(isSameSong({ ...near, artistName: 'Nachattar Gill' }, wanted), false, 'only one field may differ');
});

test('lrcmux: its spelling of the singer is accepted', async () => {
  const body = { track: { title: 'Made Up Longer Song', artist: 'Nachattar Gill', duration: 315 }, lines: [{ start: 1000, text: 'made up line' }] };
  assert.equal((await askLrcmux(wanted, async () => body)).length, 1);
});
