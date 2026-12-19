import assert from 'node:assert/strict';
import { test } from 'node:test';
import { NowPlaying } from '../now-playing.js';
import { NowSource } from '../source.js';

const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(20, 7)]);
const snap = (o = {}) => ({ title: 'T', artist: 'A', album: 'Alb', playing: true, position: 10, duration: 200, updatedAt: 1000, ...o });

function rig() {
  const pc = new NowPlaying({ source: 'pc', external: true });
  const air = new NowPlaying({ source: 'airplay', external: true });
  const source = new NowSource({ pc, air });
  const changes = [];
  source.on('change', (song) => changes.push(song?.source ?? null));
  return { pc, air, source, changes };
}

test('PC session is used until AirPlay plays', () => {
  const { pc, air, source, changes } = rig();
  pc.feed(snap({ title: 'PC' }));
  assert.equal(source.current.title, 'PC');
  assert.equal(source.current.source, 'pc');
  air.feed(snap({ title: 'Phone' }));
  assert.equal(source.current.title, 'Phone');
  assert.equal(source.current.source, 'airplay');
  assert.deepEqual(changes, ['pc', 'airplay']);
});

test('AirPlay stopping falls back to the PC session', () => {
  const { pc, air, source, changes } = rig();
  pc.feed(snap({ title: 'PC' }));
  air.feed(snap({ title: 'Phone' }));
  air.feed(null);
  assert.equal(source.current.title, 'PC');
  assert.deepEqual(changes, ['pc', 'airplay', 'pc']);
});

test('paused AirPlay yields to a playing PC player, and stays shown when the PC is not playing', () => {
  const { pc, air, source } = rig();
  air.feed(snap({ title: 'Phone', playing: false }));
  pc.feed(snap({ title: 'PC', playing: true }));
  assert.equal(source.current.title, 'PC');
  pc.feed(snap({ title: 'PC', playing: false }));
  assert.equal(source.current.title, 'Phone');
  air.feed(snap({ title: 'Phone', playing: true }));
  pc.feed(snap({ title: 'PC', playing: true }));
  assert.equal(source.current.title, 'Phone');
});

test('a change in the hidden source does not emit; seeks only come from the active one', () => {
  const { pc, air, source, changes } = rig();
  const seeks = [];
  source.on('seek', (s) => seeks.push(s.key));
  air.feed(snap({ title: 'Phone' }));
  pc.feed(snap({ title: 'PC', playing: false }));
  assert.deepEqual(changes, ['airplay']);
  air.feed(snap({ title: 'Phone', position: 100, updatedAt: 2000 }));
  pc.feed(snap({ title: 'PC', playing: false, position: 100, updatedAt: 2000 }));
  assert.deepEqual(seeks, ['a|phone|200']);
});

test('album, source and art are on the song; controls and position follow the active source', () => {
  const { pc, air, source } = rig();
  air.feed(snap());
  assert.equal(source.current.album, 'Alb');
  assert.equal(source.current.art, null);
  const path = air.setArt(jpeg);
  assert.equal(source.current.art, path);
  assert.deepEqual(source.artFor(path.slice(5)).bytes, jpeg);
  assert.equal(source.artFor('0000000000000000'), null);
  assert.equal(source.positionAt(1000), 10);
  assert.equal(source.control('next'), null);
  air.feed(null);
  assert.equal(source.current, null);
  assert.equal(source.artFor(path.slice(5)), null);
  assert.equal(pc.current, null);
});
