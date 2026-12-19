import assert from 'node:assert/strict';
import { existsSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { test } from 'node:test';
import { AirPlayFeed, cleanText, parseMetadata, parseProgress } from '../feed.js';

const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(400, 9)]);

test('metadata text is parsed from UxPlay lines and cleaned', () => {
  const raw = 'Album artist: Someone\nTitle: Song\u0007 One\nArtist: The Band\nAlbum: Long Play\nSort Name: x\nGenre: Pop\n\0';
  assert.deepEqual(parseMetadata(raw), { title: 'Song One', artist: 'The Band', album: 'Long Play' });
  assert.equal(parseMetadata('no data\n'), null);
  assert.equal(parseMetadata(''), null);
  assert.equal(cleanText('a'.repeat(500)).length, 200);
  assert.equal(cleanText('x\r\n\t\u202ey'), 'x y');
});

test('progress lines parse in the exact UxPlay format', () => {
  assert.deepEqual(parseProgress('audio progress (min:sec):   1:05; remaining:   2:10; track length 3:15'), { position: 65, duration: 195 });
  assert.equal(parseProgress('audio progress (min:sec):   0:00; remaining:   0:00; track length 0:00'), null);
  assert.equal(parseProgress('something else'), null);
});

function rig() {
  let t = 1_000_000;
  const feed = new AirPlayFeed({ now: () => t, setTimer: () => ({ unref() {} }), clearTimer: () => {} });
  const args = feed.open();
  const events = [];
  feed.on('now', (info) => events.push(['now', info]));
  feed.on('art', (img) => events.push(['art', img && img.length]));
  feed.on('disconnected', () => events.push(['disconnected']));
  const files = feed.files;
  let n = 0;
  const write = (file, data) => { writeFileSync(file, data); n++; };
  return { feed, args, files, events, write, tick: (ms = 1000) => { t += ms; feed.poll(); }, last: () => events.filter((e) => e[0] === 'now').at(-1)?.[1] };
}

test('arguments point at an app-owned temp folder that is removed on close', () => {
  const { feed, args, files } = rig();
  assert.deepEqual(args, ['-md', files.md, '-ca', files.ca, '-dacp', files.dacp]);
  assert.ok(files.md.startsWith(tmpdir()) && /wled-lightshow-airplay-/.test(files.md));
  assert.ok(existsSync(files.md) && existsSync(files.ca) && !existsSync(files.dacp));
  const dir = feed.dir;
  feed.close();
  assert.equal(existsSync(dir), false);
});

test('a song shows once its length is known, then follows progress and pause', () => {
  const { feed, files, events, write, tick, last } = rig();
  write(files.dacp, 'id\nremote\n');
  write(files.md, 'Title: Song\nArtist: Band\nAlbum: Rec\n\0');
  tick(0);
  assert.equal(events.length, 0, 'waits for the length');
  feed.line('audio progress (min:sec):   0:12; remaining:   3:00; track length 3:12');
  tick(100);
  assert.deepEqual({ ...last(), updatedAt: 0 }, { title: 'Song', artist: 'Band', album: 'Rec', duration: 192, position: 12, updatedAt: 0, playing: true, seekable: false, canNext: false, canPrev: false });
  tick(5000);
  assert.equal(last().playing, false, 'no progress for 5 s is a pause');
  feed.line('audio progress (min:sec):   0:13; remaining:   2:59; track length 3:12');
  tick(100);
  assert.equal(last().playing, true);
  feed.close();
});

test('without progress lines the song shows after 3 s as playing while connected', () => {
  const { files, write, tick, last, events } = rig();
  write(files.dacp, 'x\ny\n');
  write(files.md, 'Title: Stream\nArtist: Radio\n');
  tick(1000);
  assert.equal(events.length, 0);
  tick(3500);
  assert.equal(last().title, 'Stream');
  assert.equal(last().position, null);
  assert.equal(last().playing, true);
});

test('cover art: placeholder ignored, real image sent, tiny file clears it', () => {
  const { files, write, tick, events } = rig();
  write(files.dacp, 'x\ny\n');
  write(files.ca, Buffer.alloc(95, 1));
  tick();
  assert.equal(events.filter((e) => e[0] === 'art').length, 0);
  write(files.ca, jpeg);
  tick();
  assert.deepEqual(events.filter((e) => e[0] === 'art'), [['art', jpeg.length]]);
  write(files.ca, Buffer.alloc(95, 1));
  tick();
  assert.deepEqual(events.filter((e) => e[0] === 'art').at(-1), ['art', null]);
});

test('the connection file going away is a disconnect: song and art cleared, once', () => {
  const { files, write, tick, events } = rig();
  write(files.dacp, 'x\ny\n');
  write(files.md, 'Title: Song\nArtist: Band\n');
  write(files.ca, jpeg);
  tick(0);
  tick(4000);
  rmSync(files.dacp);
  tick();
  tick();
  assert.equal(events.filter((e) => e[0] === 'disconnected').length, 1);
  assert.equal(events.filter((e) => e[0] === 'now').at(-1)[1], null);
  assert.equal(events.filter((e) => e[0] === 'art').at(-1)[1], null);
});

test('hostile text in the files is length limited and stripped of control characters', () => {
  const { files, write, tick, last } = rig();
  write(files.dacp, 'x\ny\n');
  write(files.md, `Title: ${'A'.repeat(5000)}\u001b[31m\nArtist: <b>x</b>\u0000\n`);
  tick(0);
  tick(4000);
  assert.equal(last().title.length, 200);
  assert.equal(last().artist, '<b>x</b>');
});
