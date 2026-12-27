import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { test } from 'node:test';
import { LiveHub, previewDue } from '../live.js';
import { parseMessage } from '../messages.js';
import { makeLoop } from './fakes.js';

function join(hub, kind = 'loopback') {
  const ws = Object.assign(new EventEmitter(), { readyState: 1, bufferedAmount: 0, pictures: [], json: [], ping() {}, terminate() {}, close() {} });
  ws.send = (data, options) => (options?.binary ? ws.pictures.push(data[0]) : ws.json.push(JSON.parse(data)));
  ws.say = (message) => ws.emit('message', Buffer.from(JSON.stringify(message)), false);
  hub.attach(ws, { kind, address: kind });
  return ws;
}

test('preview message: only known pictures and rates', () => {
  const parse = (message) => parseMessage(JSON.stringify(message), {});
  assert.deepEqual(parse({ type: 'preview', views: [2], fps: 10, extra: 1 }), { type: 'preview', views: [2], fps: 10 });
  for (const bad of [{ views: [9], fps: 10 }, { views: 'x', fps: 10 }, { views: [1], fps: 1000 }, { views: [1, 1, 1, 1, 1], fps: 40 }, {}]) assert.equal(parse({ type: 'preview', ...bad }), null);
});

test('a page gets only the pictures it shows; one that never asked gets what it always got', () => {
  const { loop } = makeLoop();
  const hub = new LiveHub({ loop, phone: { info: () => ({}) }, ledTypes: {} });
  try {
    const [old, one, none] = [join(hub), join(hub), join(hub)];
    one.say({ type: 'preview', views: [2], fps: 40 });
    none.say({ type: 'preview', views: [2], fps: 0 });
    for (let i = 0; i < 3; i++) loop.emit('frame', { planned: new Uint8Array(3), simulated: new Uint8Array(3) });
    assert.deepEqual([old.pictures, one.pictures, none.pictures], [[1, 2, 1, 2, 1, 2], [2, 2, 2], []]);
  } finally {
    hub.close();
    loop.stop();
  }
});

test('10 a second is close to 10 a second', () => {
  const preview = { views: new Set([2]), fps: 10, sentAt: new Map() };
  let sent = 0;
  for (let t = 0; t < 10_000; t += 25) if (previewDue(preview, 2, t)) sent++;
  assert.ok(sent >= 95 && sent <= 105, `${sent} in 10 s`);
});

test('lyrics: sent on joining and on change, looked up only with a page open, switched from the PC only and saved', () => {
  const { loop } = makeLoop();
  const lyrics = Object.assign(new EventEmitter(), { enabled: true, script: 'any', asked: 0, song() { this.asked++; }, current: () => ({ key: 'a', status: 'loading', lines: [], plain: [] }) });
  const store = { data: {}, saved: 0, save() { this.saved++; } };
  const hub = new LiveHub({ loop, phone: { info: () => ({}) }, ledTypes: {}, lyrics, store });
  try {
    hub.broadcastState();
    assert.equal(lyrics.asked, 0);
    const pc = join(hub);
    const phone = join(hub, 'lan');
    assert.equal(pc.json.at(-1).type, 'lyrics');
    hub.broadcastState();
    assert.equal(lyrics.asked, 1);
    assert.deepEqual(phone.json.at(-1).lyrics, { on: true, script: 'any', shift: 0 });
    lyrics.emit('change', { key: 'a', status: 'none', lines: [], plain: [] });
    assert.deepEqual(phone.json.at(-1), { type: 'lyrics', key: 'a', status: 'none', lines: [], plain: [] });
    phone.say({ type: 'lyricsLookup', on: false });
    assert.equal(lyrics.enabled, true, 'a phone cannot switch it');
    pc.say({ type: 'lyricsLookup', on: false });
    assert.deepEqual([lyrics.enabled, store.data.lyricsLookup, store.saved], [false, false, 1]);
  } finally {
    hub.close();
    loop.stop();
  }
});

test('lyrics letters and unconfirmed timing: any page may set them, the letters are saved', () => {
  const parse = (message) => parseMessage(JSON.stringify(message), {});
  assert.deepEqual(parse({ type: 'lyricsScript', script: 'native' }), { type: 'lyricsScript', script: 'native' });
  assert.equal(parse({ type: 'lyricsScript', script: 'greek' }), null);
  assert.equal(parse({ type: 'lyricsTiming', on: 'yes' }), null);
  const { loop } = makeLoop();
  const timing = [];
  const lyrics = Object.assign(new EventEmitter(), { enabled: true, script: 'any', song() {}, useUnconfirmed: (on) => timing.push(on), current: () => ({ key: 'a', status: 'plain', lines: [], plain: [] }) });
  const store = { data: {}, saved: 0, save() { this.saved++; } };
  const hub = new LiveHub({ loop, phone: { info: () => ({}) }, ledTypes: {}, lyrics, store });
  try {
    const phone = join(hub, 'lan');
    phone.say({ type: 'lyricsTiming', on: true });
    phone.say({ type: 'lyricsScript', script: 'roman' });
    assert.deepEqual([timing, lyrics.script, store.data.lyricsScript, store.saved], [[true], 'roman', 'roman', 1]);
    hub.broadcastState();
    assert.deepEqual(phone.json.at(-1).lyrics, { on: true, script: 'roman', shift: 0 });
  } finally {
    hub.close();
    loop.stop();
  }
});

test('lyrics delay: overall is saved in settings, the song delay goes to the lyrics', () => {
  const parse = (message) => parseMessage(JSON.stringify(message), {});
  assert.deepEqual(parse({ type: 'lyricsShift', scope: 'all', ms: -250 }), { type: 'lyricsShift', scope: 'all', ms: -250 });
  for (const bad of [{ scope: 'x', ms: 0 }, { scope: 'song', ms: 10_001 }, { scope: 'all', ms: 1.5 }, { scope: 'all' }]) assert.equal(parse({ type: 'lyricsShift', ...bad }), null);
  const { loop } = makeLoop();
  const songs = [];
  const lyrics = Object.assign(new EventEmitter(), { enabled: true, script: 'any', song() {}, shiftSong: (ms) => songs.push(ms), current: () => ({ key: 'a', status: 'none', lines: [], plain: [] }) });
  const store = { data: { lyricsShift: 0 }, saved: 0, save() { this.saved++; } };
  const hub = new LiveHub({ loop, phone: { info: () => ({}) }, ledTypes: {}, lyrics, store });
  try {
    const phone = join(hub, 'lan');
    phone.say({ type: 'lyricsShift', scope: 'song', ms: 500 });
    phone.say({ type: 'lyricsShift', scope: 'all', ms: -250 });
    hub.broadcastState();
    assert.deepEqual([songs, store.data.lyricsShift, store.saved, phone.json.at(-1).lyrics.shift], [[500], -250, 1, -250]);
  } finally {
    hub.close();
    loop.stop();
  }
});

test('the lrcmux switch: on unless saved off, set from the PC only', () => {
  const { loop } = makeLoop();
  const lyrics = Object.assign(new EventEmitter(), { enabled: true, fallback: true, script: 'any', song() {}, current: () => ({ key: 'a', status: 'none', lines: [], plain: [] }) });
  const store = { data: { lyricsFallback: true }, saved: 0, save() { this.saved++; } };
  const hub = new LiveHub({ loop, phone: { info: () => ({}) }, ledTypes: {}, lyrics, store });
  try {
    const [pc, phone] = [join(hub), join(hub, 'lan')];
    phone.say({ type: 'lyricsFallback', on: false });
    assert.equal(lyrics.fallback, true, 'a phone cannot switch it');
    pc.say({ type: 'lyricsFallback', on: false });
    hub.broadcastState();
    assert.deepEqual([lyrics.fallback, store.data.lyricsFallback, store.saved, phone.json.at(-1).lyrics.fallback], [false, false, 1, false]);
  } finally {
    hub.close();
    loop.stop();
  }
});

test('covers: the sharper one replaces the player cover for its own song; the source is chosen on the PC and saved', () => {
  const parse = (message) => parseMessage(JSON.stringify(message), {});
  assert.equal(parse({ type: 'coverSource', source: 'elsewhere' }), null);
  let cover = null;
  let again = 0;
  const covers = Object.assign(new EventEmitter(), { source: 'itunes', song() {}, current: () => cover, again: () => { again++; } });
  const song = { key: 'a', art: '/art/1111111111111111' };
  const { loop } = makeLoop();
  Object.assign(loop, { state: () => ({ song }), media() {} });
  const store = { data: {}, save() {} };
  const hub = new LiveHub({ loop, phone: { info: () => ({}) }, ledTypes: {}, covers, store });
  try {
    const pc = join(hub);
    const phone = join(hub, 'lan');
    const shown = () => { hub.broadcastState(); return phone.json.at(-1); };
    assert.equal(shown().song.art, song.art);
    cover = { key: 'b', source: 'itunes', art: '/art/2222222222222222', link: 'https://music.apple.com/x' };
    assert.equal(shown().song.art, song.art, 'another song');
    cover = { ...cover, key: 'a' };
    assert.deepEqual([shown().song.art, phone.json.at(-1).song.cover], [cover.art, { source: 'itunes', link: cover.link }]);
    phone.say({ type: 'coverSource', source: 'player' });
    assert.equal(covers.source, 'itunes', 'a phone cannot switch it');
    pc.say({ type: 'coverSource', source: 'player' });
    assert.deepEqual([covers.source, store.data.coverSource], ['player', 'player']);
    phone.say({ type: 'media', action: 'cover' });
    assert.equal(again, 1);
  } finally {
    hub.close();
    loop.stop();
  }
});
