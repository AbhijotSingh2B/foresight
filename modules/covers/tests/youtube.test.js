import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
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
  const covers = new CoverLookup({ dir, fetch, now: () => clock.t, ...options });
  const play = async (song = SONG) => { covers.song(song); clock.t += 3000; covers.song(song); await settle(); };
  return { covers, calls, play, dir, clock };
}

const ART = 'https://yt3.googleusercontent.com/abc=w60-h60-l90-rj';
const row = ({ title = 'Test Song', line = 'Test Band • Test Album • 3:00', id = 'abcdefghij1', art = ART } = {}) => ({ musicResponsiveListItemRenderer: {
  flexColumns: [title, line].map((text) => ({ musicResponsiveListItemFlexColumnRenderer: { text: { runs: [{ text }] } } })),
  playlistItemData: { videoId: id },
  thumbnail: { musicThumbnailRenderer: { thumbnail: { thumbnails: [{ url: art }] } } },
} });
// iTunes finds nothing; YouTube answers with `rows`.
const service = (rows, youtube) => (url) => {
  if (url.hostname === 'itunes.apple.com') return json({ results: [] });
  if (url.hostname === 'music.youtube.com') return youtube?.() ?? json({ contents: rows });
  return image(jpeg(7));
};
const hosts = (calls) => calls.map((c) => c.hostname);

test('youtube is asked first, with the large song picture; iTunes only when it has no match', async (t) => {
  const { covers, calls, play } = setup(t, { answer: service([row()]) });
  await play();
  await play();
  assert.deepEqual(hosts(calls), ['music.youtube.com', 'yt3.googleusercontent.com']);
  assert.equal(calls[1].href, 'https://yt3.googleusercontent.com/abc=w1200-h1200-l90-rj');
  assert.equal(covers.current().source, 'youtube');
  assert.equal(covers.current().link, 'https://music.youtube.com/watch?v=abcdefghij1');

  const miss = setup(t, { answer: (url) => (url.hostname === 'music.youtube.com' ? json({ contents: [] }) : null) });
  await miss.play();
  await miss.play();
  assert.deepEqual(hosts(miss.calls), ['music.youtube.com', 'itunes.apple.com', 'is1-ssl.mzstatic.com']);
  assert.equal(miss.covers.current().source, 'itunes');
});

test('youtube gets no cookies or key, and follows no redirect', async (t) => {
  let asked;
  const dir = mkdtempSync(join(tmpdir(), 'covers-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  let now = 0;
  const answer = service([row()]);
  const covers = new CoverLookup({ dir, now: () => now, fetch: async (url, options) => {
    if (url.includes('youtube.com')) asked = { url, options };
    return answer(new URL(url));
  } });
  covers.song(SONG);
  now = 3000;
  covers.song(SONG);
  await settle();
  covers.song(SONG); // iTunes had no match: now the next one
  await settle();
  assert.equal(asked.url, 'https://music.youtube.com/youtubei/v1/search?prettyPrint=false');
  assert.equal(asked.options.method, 'POST');
  assert.equal(asked.options.redirect, 'error');
  assert.deepEqual(Object.keys(asked.options.headers).sort(), ['content-type', 'user-agent']);
  assert.equal(JSON.parse(asked.options.body).query, 'Test Song Test Band');
});

test('youtube: the same strict match, and only song pictures', async (t) => {
  const rows = [row({ title: 'Other Song' }), row({ line: 'Someone • X • 3:00' }), row({ line: 'Test Band • Test Album • 3:20' }),
    row({ art: 'https://i.ytimg.com/vi/x/hq720.jpg' }), row({ id: 'bad id' }),
    row({ line: 'Test Band • Best Of • 3:01', id: 'compilation' }), row({ id: 'rightalbum1' })];
  const { covers, play } = setup(t, { answer: service(rows) });
  await play();
  await play();
  assert.match(covers.current().link, /rightalbum1$/);
});

test('each choice asks what it says, and each source keeps its own answer', async (t) => {
  const only = setup(t, { source: 'itunesonly', answer: service([row()]) });
  await only.play();
  await only.play();
  assert.deepEqual(hosts(only.calls), ['itunes.apple.com', 'itunes.apple.com']); // the song, then the artist
  only.covers.source = 'youtube';
  await only.play();
  assert.equal(only.covers.current().source, 'youtube');
  only.covers.source = 'itunesonly';
  assert.equal(only.covers.current(), null);
});

test('youtube refusing rests it for an hour and iTunes answers meanwhile', async (t) => {
  let status = 403;
  const youtube = () => (status === 200 ? null : json({}, status));
  const { calls, play, clock } = setup(t, { answer: (url) => (url.hostname === 'music.youtube.com' ? youtube() ?? json({ contents: [row()] }) : null) });
  await play();
  await play();
  assert.deepEqual(hosts(calls), ['music.youtube.com', 'itunes.apple.com', 'is1-ssl.mzstatic.com']);
  await play({ ...SONG, key: 'k2', duration: 181 });
  assert.equal(hosts(calls).filter((h) => h === 'music.youtube.com').length, 1, 'still resting');
  status = 200;
  clock.t += 3600_000;
  await play({ ...SONG, key: 'k3', duration: 182 });
  assert.equal(hosts(calls).filter((h) => h === 'music.youtube.com').length, 2);
});
