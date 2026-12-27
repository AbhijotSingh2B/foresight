import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CoverLookup } from '../index.js';

const SONG = { key: 'k1', title: 'Test Song', artist: 'Test Band', album: 'Test Album', duration: 180, playing: true };
const jpeg = (n) => Buffer.from([0xff, 0xd8, 0xff, n, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
const hit = (over = {}) => ({ trackName: 'Test Song', artistName: 'Test Band', collectionName: 'Test Album', trackTimeMillis: 180_400, artworkUrl100: 'https://is1-ssl.mzstatic.com/a/100x100bb.jpg', trackViewUrl: 'https://music.apple.com/in/album/x/1?i=2', ...over });
const json = (body, status = 200) => ({ status, ok: status < 300, headers: new Headers(), text: async () => JSON.stringify(body) });
const image = (bytes, status = 200) => ({ status, ok: status < 300, headers: new Headers(), arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length) });
const settle = async () => { for (let i = 0; i < 40; i++) await new Promise((resolve) => setImmediate(resolve)); };

function setup(t, { answer, dir = mkdtempSync(join(tmpdir(), 'covers-')), ...options } = {}) {
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const clock = { t: 1_000_000 };
  const calls = [];
  const fetch = async (url) => {
    calls.push(new URL(url));
    return answer?.(new URL(url)) ?? (new URL(url).pathname.startsWith('/search') ? json({ results: [hit()] }) : image(jpeg(1)));
  };
  const covers = new CoverLookup({ dir, fetch, now: () => clock.t, source: 'itunesonly', ...options });
  const play = async (song = SONG) => { covers.song(song); clock.t += 3000; covers.song(song); await settle(); };
  return { covers, calls, play, dir, clock };
}

test('itunes: asks with title and artist only, takes the large picture and its link', async (t) => {
  const { covers, calls, play } = setup(t);
  await play();
  assert.equal(calls[0].origin + calls[0].pathname, 'https://itunes.apple.com/search');
  assert.deepEqual(Object.fromEntries(calls[0].searchParams), { term: 'Test Song Test Band', country: 'IN', media: 'music', entity: 'song', limit: '10' });
  assert.equal(calls[1].pathname, '/a/1200x1200bb.jpg');
  const now = covers.current();
  assert.equal(now.key, 'k1');
  assert.equal(now.source, 'itunes');
  assert.equal(now.link, 'https://music.apple.com/in/album/x/1?i=2');
  assert.deepEqual(covers.artFor(now.art.slice(5)), { type: 'image/jpeg', bytes: jpeg(1) });
});

test('itunes: title, artist and length must agree; the album decides between releases', async (t) => {
  const results = [hit({ trackName: 'Other Song' }), hit({ artistName: 'Someone' }), hit({ trackTimeMillis: 200_000 }),
    hit({ collectionName: 'Best Of', artworkUrl100: 'https://is1-ssl.mzstatic.com/best/100x100bb.jpg' }),
    hit({ artworkUrl100: 'https://is1-ssl.mzstatic.com/right/100x100bb.jpg' })];
  const { calls, play } = setup(t, { answer: (url) => (url.pathname === '/search' ? json({ results }) : null) });
  await play();
  assert.equal(calls[1].pathname, '/right/1200x1200bb.jpg');
});

test('no match, no length or a strange picture address: the player cover stays, and the miss is remembered', async (t) => {
  for (const results of [[hit({ trackName: 'Other' })], [hit({ artworkUrl100: 'https://example.com/100x100bb.jpg' })]]) {
    const { covers, calls, play } = setup(t, { source: 'itunesonly', answer: () => json({ results }) });
    await play();
    await play();
    assert.equal(covers.current(), null);
    assert.equal(calls.length, 2); // the song search, then the artist
  }
  const { calls, play } = setup(t);
  await play({ ...SONG, duration: 0 });
  assert.equal(calls.length, 0);
});

test('saved on this PC: a song is looked up once, and each source keeps its own', async (t) => {
  const first = setup(t);
  await first.play();
  first.covers.close();
  const second = setup(t, { dir: first.dir });
  await second.play();
  assert.equal(second.calls.length, 0);
  assert.equal(second.covers.current().source, 'itunes');
  second.covers.source = 'player';
  assert.equal(second.covers.current(), null);
  await second.play();
  assert.equal(second.calls.length, 0, 'player covers send nothing');
});

test('the saved folder is capped: the oldest goes', async (t) => {
  const { play, dir } = setup(t, { maxBytes: 30 });
  for (const n of [1, 2, 3, 4]) await play({ ...SONG, key: `k${n}`, title: 'Test Song', duration: 180 + n / 10 + (n % 2) });
  assert.ok(readdirSync(dir).filter((f) => f.endsWith('.img')).length <= 2);
});

test('again() asks afresh; a 403 rests the service', async (t) => {
  let status = 200;
  const { covers, calls, play, clock } = setup(t, { answer: (url) => (url.pathname === '/search' && status !== 200 ? json({}, status) : null) });
  await play();
  covers.again();
  await play();
  assert.equal(calls.length, 4);
  status = 403;
  covers.again();
  await play();
  await play();
  assert.equal(calls.length, 5);
  status = 200;
  clock.t += 3600_000;
  await play();
  assert.ok(covers.current());
});

test('coverart: MusicBrainz takes its turn, then the archive by release group', async (t) => {
  const recordings = [{ title: 'Test Song', length: 180_000, 'artist-credit': [{ name: 'Test Band' }], releases: [
    { title: 'Hits', status: 'Official', 'release-group': { id: '11111111-1111-1111-1111-111111111111', 'secondary-types': ['Compilation'] } },
    { title: 'Test Album', status: 'Official', 'release-group': { id: '22222222-2222-2222-2222-222222222222' } },
  ] }];
  let turns = 0;
  const { covers, calls, play } = setup(t, {
    source: 'coverart',
    musicbrainz: { turn: async () => { turns += 1; return true; } },
    answer: (url) => (url.hostname === 'musicbrainz.org' ? json({ recordings }) : image(jpeg(2))),
  });
  await play();
  assert.equal(turns, 1);
  assert.equal(calls[1].href, 'https://coverartarchive.org/release-group/22222222-2222-2222-2222-222222222222/front-1200');
  assert.equal(covers.current().link, 'https://musicbrainz.org/release-group/22222222-2222-2222-2222-222222222222');
});
