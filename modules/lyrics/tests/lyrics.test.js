import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LyricsLookup } from '../index.js';
import { parseLrc, plainLines } from '../lrc.js';
import { pickMatch, wantedSong } from '../match.js';

// All words here are made up for the tests.
const LRC = '[00:01.00] First made up line\n[00:04.50] Second made up line\n[00:08.00]';
const SONG = { key: 'k1', title: 'Test Song', artist: 'Test Band', album: 'Test Album', duration: 180, playing: true };
const RECORD = { trackName: 'Test Song', artistName: 'Test Band', albumName: 'Test Album', duration: 181, instrumental: false, plainLyrics: 'First made up line', syncedLyrics: LRC };

const settle = async () => { for (let i = 0; i < 12; i++) await new Promise((resolve) => setImmediate(resolve)); };
const reply = (body, status = 200) => ({ status, ok: status < 300, headers: new Headers(), text: async () => JSON.stringify(body) });

function setup({ answer = () => reply(RECORD), ...options } = {}) {
  const clock = { t: 1_000_000 };
  const calls = [];
  const lookup = new LyricsLookup({ now: () => clock.t, version: '2.1.5+abc123', fetch: async (url, init) => { calls.push({ url: new URL(url), init }); return answer(new URL(url), calls.length); }, ...options });
  const play = async (song, ms = 3000) => { lookup.song(song); clock.t += ms; lookup.song(song); await settle(); };
  return { lookup, clock, calls, play };
}

test('parseLrc: order, repeated stamps, word stamps, offset, rubbish', () => {
  assert.deepEqual(parseLrc('[ar:Someone]\n[00:10.5][00:02.25] <00:02.30>Again  now\nno stamp\n[00:05]'), [
    { at: 2.25, text: 'Again now' }, { at: 5, text: '' }, { at: 10.5, text: 'Again now' },
  ]);
  assert.deepEqual(parseLrc('[offset:+500]\n[00:01.00] a'), [{ at: 0.5, text: 'a' }]);
  assert.deepEqual([parseLrc(null), parseLrc('x'), plainLines(''), plainLines('a\n\nb')], [[], [], [], ['a', '', 'b']]);
});

test('pickMatch: refuses another artist or length, prefers timed lyrics', () => {
  const wanted = wantedSong(SONG);
  assert.equal(pickMatch([{ ...RECORD, artistName: 'Other Band' }], wanted), null);
  assert.equal(pickMatch([{ ...RECORD, duration: 190 }], wanted), null);
  const plain = { ...RECORD, syncedLyrics: null };
  assert.equal(pickMatch([plain, RECORD], wanted), RECORD);
  assert.equal(pickMatch([{ ...RECORD, artistName: 'Test Band feat. Guest' }], wanted)?.trackName, 'Test Song');
  assert.equal(pickMatch('rubbish', wanted), null);
});

test('asks once, after 3 s of playing, and sends only the four fields and the app name', async () => {
  const { lookup, calls, play, clock } = setup();
  const seen = [];
  lookup.on('change', (now) => seen.push(now.status));
  lookup.song(SONG);
  clock.t += 2900;
  lookup.song(SONG);
  await settle();
  assert.equal(calls.length, 0, 'not before 3 s');
  await play(SONG);
  for (let i = 0; i < 5; i++) await play(SONG);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url.origin + calls[0].url.pathname, 'https://lrclib.net/api/get');
  assert.deepEqual(Object.fromEntries(calls[0].url.searchParams), { track_name: 'Test Song', artist_name: 'Test Band', album_name: 'Test Album', duration: '180' });
  assert.deepEqual(calls[0].init.headers, { 'user-agent': 'WLEDLightShow/2.1.5', accept: 'application/json' });
  assert.equal(calls[0].init.body, undefined);
  assert.deepEqual(seen, ['loading', 'timed']);
  assert.equal(lookup.current().lines.length, 3);
  assert.equal(lookup.current().key, 'k1');
});

test('never asks for clips, songs without an artist, while paused, or when switched off', async () => {
  const { lookup, calls, play } = setup();
  await play({ ...SONG, key: 'a', clip: true });
  await play({ ...SONG, key: 'b', artist: '' });
  await play({ ...SONG, key: 'c', playing: false });
  await play(null);
  lookup.enabled = false;
  await play({ ...SONG, key: 'd' });
  assert.equal(calls.length, 0);
  assert.equal(lookup.current().status, 'off');
});

test('no album: searches; no length: shown untimed', async () => {
  const { lookup, calls, play } = setup({ answer: () => reply([RECORD]) });
  await play({ ...SONG, album: null, duration: null });
  assert.equal(calls[0].url.pathname, '/api/search');
  assert.equal(lookup.current().status, 'plain');
});

test('not found is remembered for 7 days; an error waits before the next try', async () => {
  const { lookup, calls, play, clock } = setup({ answer: (url) => (url.pathname.endsWith('get') ? reply({}, 404) : reply([])) });
  await play(SONG);
  assert.equal(lookup.current().status, 'none');
  const asked = calls.length;
  await play({ ...SONG, key: 'k2', title: 'Test Song' });
  assert.equal(calls.length, asked, 'same song again');
  clock.t += 8 * 24 * 3600_000;
  await play({ ...SONG, key: 'k3' });
  assert.ok(calls.length > asked);

  const broken = setup({ answer: () => reply({}, 500) });
  await broken.play(SONG);
  assert.equal(broken.lookup.current().status, 'error');
  await broken.play(SONG, 5000);
  assert.equal(broken.calls.length, 1, 'waits');
  await broken.play(SONG, 15_000);
  assert.equal(broken.calls.length, 2);
});

test('an answer for the song before never shows on the next one', async () => {
  let answerFirst;
  const { lookup, play } = setup({ answer: (url, n) => (n === 1 ? new Promise((resolve) => { answerFirst = () => resolve(reply(RECORD)); }) : reply({}, 404)) });
  await play(SONG);
  lookup.song({ ...SONG, key: 'next', title: 'Another Song' });
  answerFirst();
  await settle();
  assert.equal(lookup.current().key, 'next');
  assert.equal(lookup.current().status, 'loading');
});

test('answers are kept on this PC across restarts', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'lyrics-'));
  try {
    const file = join(dir, 'lyrics.json');
    const first = setup({ file });
    await first.play(SONG);
    first.lookup.close();
    const second = setup({ file });
    second.lookup.song({ ...SONG, key: 'later' });
    assert.equal(second.lookup.current().status, 'timed', 'at once, without waiting');
    await second.play({ ...SONG, key: 'later' });
    assert.equal(second.calls.length, 0);
    second.lookup.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
