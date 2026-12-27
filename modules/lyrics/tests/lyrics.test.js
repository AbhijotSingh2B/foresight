import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LyricsLookup } from '../index.js';
import { parseLrc, plainLines } from '../lrc.js';
import { artistNames, isMatch, isSameSong, wantedSong } from '../match.js';
import { readRecords } from '../answer.js';
import { isGarbled, scriptOf } from '../script.js';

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

const PUNJABI = '[00:01.00] ਪਹਿਲੀ ਬਣਾਈ ਸਤਰ\n[00:04.50] ਦੂਜੀ ਬਣਾਈ ਸਤਰ';

test('same song: the title and one artist in common; a match also needs the length', () => {
  const wanted = wantedSong({ ...SONG, artist: 'Test Band, Guest and Friend' });
  assert.deepEqual(artistNames('Guest feat. Test Band & Zed'), ['guestfeattestbandandzed', 'guest', 'testband', 'zed']);
  assert.ok(isMatch(RECORD, wanted), 'the first artist alone is enough');
  assert.ok(isMatch({ ...RECORD, artistName: 'Friend' }, wanted));
  assert.ok(!isSameSong({ ...RECORD, artistName: 'Other Band' }, wanted));
  assert.ok(!isSameSong({ ...RECORD, trackName: 'Other Song' }, wanted));
  assert.ok(isSameSong({ ...RECORD, duration: 190 }, wanted) && !isMatch({ ...RECORD, duration: 190 }, wanted));
});

test('readRecords: timed first; another length gives plain words with unconfirmed timing', () => {
  const wanted = wantedSong(SONG);
  const plain = { ...RECORD, syncedLyrics: null };
  assert.equal(readRecords([plain, RECORD], wanted).status, 'timed');
  assert.equal(readRecords([{ ...RECORD, artistName: 'Other Band' }], wanted).status, 'none');
  assert.equal(readRecords('rubbish', wanted).status, 'none');
  const far = { ...RECORD, duration: 240, syncedLyrics: '[00:02.00] far' };
  const near = { ...RECORD, duration: 190, syncedLyrics: '[00:03.00] near' };
  const got = readRecords([far, near], wanted);
  assert.deepEqual([got.status, got.plain, got.unconfirmed], ['plain', ['First made up line'], [{ at: 3, text: 'near' }]]);
  const both = readRecords([plain, near], wanted);
  assert.deepEqual([both.status, both.unconfirmed.length], ['plain', 1], 'right length, untimed: the other timing is offered');
  assert.equal(readRecords([{ ...RECORD, instrumental: true, syncedLyrics: null, plainLyrics: null }, near], wanted).status, 'instrumental');
});

test('readRecords: keeps the other letters too', () => {
  assert.deepEqual([scriptOf('ਪਹਿਲੀ ਸਤਰ'), scriptOf('पहली पंक्ति oh'), scriptOf('pehli satar'), scriptOf('')], ['native', 'native', 'roman', 'roman']);
  const got = readRecords([RECORD, { ...RECORD, syncedLyrics: PUNJABI }], wantedSong(SONG));
  assert.equal(got.lines[0].text, 'First made up line');
  assert.equal(got.other.lines[0].text, 'ਪਹਿਲੀ ਬਣਾਈ ਸਤਰ');
});

test('searches again with the first artist, then the title alone', async () => {
  const song = { ...SONG, artist: 'Test Band, Guest', album: null };
  const { lookup, calls, play } = setup({ answer: (url) => reply(url.searchParams.get('artist_name') ? [] : [RECORD]) });
  await play(song);
  assert.deepEqual(calls.map((c) => c.url.searchParams.get('artist_name')), ['Test Band, Guest', 'Test Band', null]);
  assert.equal(lookup.current().status, 'timed');
});

test('unconfirmed timing is offered, switched on per song and remembered', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'lyr-'));
  const file = join(dir, 'lyrics.json');
  try {
    const answer = () => reply([{ ...RECORD, duration: 200 }]);
    const first = setup({ file, answer });
    await first.play({ ...SONG, album: null });
    assert.deepEqual([first.lookup.current().status, first.lookup.current().useUnconfirmed, first.lookup.current().unconfirmed.length], ['plain', false, 3]);
    let changes = 0;
    first.lookup.on('change', () => changes++);
    first.lookup.useUnconfirmed(true);
    assert.deepEqual([first.lookup.current().useUnconfirmed, changes], [true, 1]);
    first.lookup.close();
    const again = setup({ file, answer });
    again.lookup.song({ ...SONG, album: null });
    assert.deepEqual([again.lookup.current().useUnconfirmed, again.calls.length], [true, 0]);
    again.lookup.close();
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('the chosen letters are shown, and looked for when the first answer lacks them', async () => {
  const native = { ...RECORD, syncedLyrics: PUNJABI };
  const { lookup, calls, play } = setup({ script: 'native', answer: (url) => reply(url.pathname.endsWith('get') ? RECORD : [RECORD, native]) });
  await play(SONG);
  assert.equal(calls.length, 2);
  assert.equal(lookup.current().lines[0].text, 'ਪਹਿਲੀ ਬਣਾਈ ਸਤਰ');
  lookup.script = 'roman';
  assert.equal(lookup.current().lines[0].text, 'First made up line');
  lookup.script = 'any';
  assert.equal(lookup.current().lines[0].text, 'First made up line');
});

test('"not found" from the old search is asked again; found words are kept', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'lyr-'));
  const file = join(dir, 'lyrics.json');
  try {
    writeFileSync(file, JSON.stringify({ version: 1, songs: [['test band|test song|180', { at: 1_000_000, status: 'none' }]] }));
    const { play, calls } = setup({ file });
    await play(SONG);
    assert.equal(calls.length, 1);
  } finally { rmSync(dir, { recursive: true, force: true }); }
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

test('a delay per song is saved, limited, and survives looking the song up again', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'lyr-'));
  const file = join(dir, 'lyrics.json');
  try {
    const first = setup({ file });
    await first.play(SONG);
    assert.equal(first.lookup.current().shift, 0);
    let changes = 0;
    first.lookup.on('change', () => changes++);
    first.lookup.shiftSong(750);
    first.lookup.shiftSong(99_000);
    assert.deepEqual([first.lookup.current().shift, changes], [10_000, 2]);
    first.lookup.shiftSong(-500);
    first.lookup.script = 'native'; // looks again for the other letters
    await first.play(SONG);
    assert.deepEqual([first.calls.length > 1, first.lookup.current().shift], [true, -500]);
    first.lookup.close();
    const again = setup({ file, script: 'native' });
    again.lookup.song(SONG);
    assert.equal(again.lookup.current().shift, -500);
    again.lookup.close();
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

const MUX = { track: { title: 'Test Song', artist: 'Test Band', duration: 180 }, meta: { level: 'line' }, lines: [{ text: 'Fallback made up line', start: 1500 }, { text: 'And another', start: 61_250 }] };
const isMux = (url) => url.hostname === 'api.lrcmux.dev';

test('lrcmux is asked only when LRCLIB has no timed words, with the title and artist alone', async () => {
  const found = setup({ fallback: true });
  await found.play(SONG);
  assert.ok(!found.calls.some((c) => isMux(c.url)), 'LRCLIB had them');

  const { lookup, calls, play } = setup({ fallback: true, answer: (url) => reply(isMux(url) ? MUX : []) });
  await play(SONG);
  const asked = calls.filter((c) => isMux(c.url));
  assert.equal(asked.length, 1);
  assert.deepEqual(Object.fromEntries(asked[0].url.searchParams), { artist: 'Test Band', title: 'Test Song', level: 'line' });
  assert.deepEqual(lookup.current().lines, [{ at: 1.5, text: 'Fallback made up line' }, { at: 61.25, text: 'And another' }]);
  const count = calls.length;
  await play({ ...SONG, key: 'again' });
  assert.equal(calls.length, count, 'the answer is kept');
});

test('lrcmux: another song is refused, and its failure leaves what LRCLIB found', async () => {
  const wrong = setup({ fallback: true, answer: (url) => reply(isMux(url) ? { ...MUX, track: { ...MUX.track, artist: 'Other Band' } } : []) });
  await wrong.play(SONG);
  assert.equal(wrong.lookup.current().status, 'none');

  const plain = { ...RECORD, syncedLyrics: null };
  const { lookup, calls, play, clock } = setup({ fallback: true, answer: (url) => (isMux(url) ? reply({}, 429) : reply(url.pathname.endsWith('get') ? plain : [plain])) });
  await play(SONG);
  assert.deepEqual([lookup.current().status, lookup.current().plain], ['plain', ['First made up line']]);
  const count = calls.length;
  for (let i = 0; i < 3; i++) await play(SONG);
  assert.equal(calls.length, count, 'not asked over and over');
  clock.t += 3600_001;
  await play({ ...SONG, key: 'later' });
  assert.ok(calls.length > count, 'tried again after an hour');
});

test('lrcmux covers for LRCLIB while it is down; with nothing from either, it is an error', async () => {
  const down = (mux) => setup({ fallback: true, answer: (url) => (isMux(url) ? reply(mux, mux ? 200 : 404) : reply({}, 500)) });
  const covered = down(MUX);
  await covered.play(SONG);
  assert.equal(covered.lookup.current().status, 'timed');
  const asked = covered.calls.length;
  await covered.play({ ...SONG, key: 'next', title: 'Next Song' });
  assert.ok(covered.calls.slice(asked).every((c) => isMux(c.url)), 'LRCLIB is left alone while it backs off');

  const none = down(null);
  await none.play(SONG);
  assert.equal(none.lookup.current().status, 'error');
  const count = none.calls.length;
  await none.play(SONG, 100);
  assert.equal(none.calls.length, count);
});

test('switching lrcmux on asks again for songs without timed words; off never asks it', async () => {
  const { lookup, calls, play } = setup({ answer: (url) => reply(isMux(url) ? MUX : []) });
  await play(SONG);
  assert.ok(!calls.some((c) => isMux(c.url)));
  lookup.fallback = true;
  await play(SONG);
  assert.equal(lookup.current().status, 'timed');
});

// Roman letters turned into Devanagari one by one, as some LRCLIB records hold them.
const BROKEN = '[00:01.00] Kइद डे ःअलत षि\n[00:04.50] ंआदेय टिमे ऑ Cहो टेर';

test('garbled text: recognised, and proper Indian text is not mistaken for it', () => {
  assert.equal(isGarbled(BROKEN), true);
  assert.equal(isGarbled(PUNJABI), false);
  assert.equal(isGarbled('पहली बनाई पंक्ति\nदूसरी पंक्ति yeah'), false);
  assert.equal(isGarbled('Made up words only'), false);
});

test('readRecords: a garbled record is passed over, even alone', () => {
  const wanted = { title: 'Test Song', artist: 'Test Band', album: null, duration: 180 };
  const broken = { ...RECORD, syncedLyrics: BROKEN, plainLyrics: '' };
  const good = { ...RECORD, syncedLyrics: PUNJABI, plainLyrics: '' };
  assert.equal(readRecords([broken, good], wanted).lines[0].text, 'ਪਹਿਲੀ ਬਣਾਈ ਸਤਰ');
  assert.deepEqual(readRecords([broken], wanted), { status: 'none' });
});

test('a saved garbled answer is looked up again', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'lyrics-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'lyrics.json');
  const lines = [{ at: 1, text: 'Kइद डे ःअलत षि' }];
  writeFileSync(file, JSON.stringify({ version: 2, songs: [['test band|test song|180', { status: 'timed', lines, at: 1_000_000 }]] }));
  const { lookup, calls, play } = setup({ file });
  t.after(() => lookup.close());
  await play(SONG);
  assert.equal(calls.length, 1);
});
