import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CoverLookup } from '../index.js';

const SONG = { key: 'k1', title: 'Hidden Song', artist: 'Some Singer, A Guest', album: '', duration: 163, playing: true };
const track = (over) => ({ wrapperType: 'track', trackName: 'Hidden Song', artistName: 'Some Singer', collectionName: 'Single', trackTimeMillis: 163_200, artworkUrl100: 'https://is1-ssl.mzstatic.com/a/100x100bb.jpg', trackViewUrl: 'https://music.apple.com/in/album/x/1?i=2', ...over });
const json = (body, status = 200) => ({ status, ok: status < 300, headers: new Headers(), text: async () => JSON.stringify(body) });
const bytes = new Uint8Array([0xff, 0xd8, 0xff, 1, 0, 0, 0, 0, 0, 0, 0, 0]);
const picture = { status: 200, ok: true, headers: new Headers(), arrayBuffer: async () => bytes.buffer };
const settle = async () => { for (let i = 0; i < 40; i++) await new Promise((resolve) => setImmediate(resolve)); };

// Apple's song search misses the song; the artist's own list has it.
const apple = (url) => {
  if (url.hostname !== 'itunes.apple.com') return picture;
  if (url.pathname === '/lookup') return json({ results: [{ wrapperType: 'artist', artistName: 'Some Singer' }, track({ trackName: 'Another' }), track()] });
  if (url.searchParams.get('entity') === 'musicArtist') return json({ results: [{ artistName: 'Some Singer Band', artistId: 1 }, { artistName: 'Some Singer', artistId: 42 }] });
  return json({ results: [track({ trackName: 'Another' })] });
};

function setup(t, answer = apple, dir = mkdtempSync(join(tmpdir(), 'covers-'))) {
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const clock = { t: 1_000_000 };
  const calls = [];
  const covers = new CoverLookup({ dir, now: () => clock.t, source: 'itunesonly', fetch: async (url) => { calls.push(new URL(url)); return answer(new URL(url)); } });
  const play = async () => { covers.song(SONG); clock.t += 3000; covers.song(SONG); await settle(); };
  return { covers, calls, play, clock };
}

test('a song the search misses is found in the first artist\'s own songs', async (t) => {
  const { covers, calls, play } = setup(t);
  await play();
  assert.deepEqual(Object.fromEntries(calls[1].searchParams), { term: 'Some Singer', country: 'IN', media: 'music', entity: 'musicArtist', limit: '10' });
  assert.deepEqual(Object.fromEntries(calls[2].searchParams), { id: '42', country: 'IN', entity: 'song', limit: '200' });
  assert.equal(covers.current().link, 'https://music.apple.com/in/album/x/1?i=2');
});

test('a miss saved by the old rule is asked again', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'covers-'));
  writeFileSync(join(dir, 'index.json'), JSON.stringify([['itunes|some singer, a guest|hidden song|163', { at: 999_000 }]]));
  const { covers, play } = setup(t, apple, dir);
  await play();
  assert.ok(covers.current());
});

test('a busy service is not remembered as a miss', async (t) => {
  let busy = true;
  const { covers, play, clock } = setup(t, (url) => (busy && url.pathname === '/lookup' ? json({}, 503) : apple(url)));
  await play();
  assert.equal(covers.current(), null);
  busy = false;
  clock.t += 3600_000;
  await play();
  assert.ok(covers.current(), 'asked again after its rest');
});
