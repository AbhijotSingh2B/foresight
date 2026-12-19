import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { AUTO_CONFIG, Picker } from '../../pick/index.js';
import { Show } from '../../show/index.js';
import { EventLog } from '../event-log.js';
import { parseMessage } from '../messages.js';
import { loadStore } from '../settings.js';
import { readVersion } from '../version.js';
import { FakeAnalyser, FakeMemory, FakeNowPlaying, makeLoop, makeStore } from './fakes.js';

const real = (options = {}) => makeLoop({ Show, Picker, autoConfig: AUTO_CONFIG, ...options });

test('slider messages parse; other shapes are ignored', () => {
  assert.deepEqual(parseMessage('{"type":"slider","system":"flow","id":"sparkle","value":1.5}', {}), { type: 'slider', system: 'flow', id: 'sparkle', value: 1.5 });
  for (const bad of ['{"type":"slider","system":"flow","id":"sparkle","value":"1"}', '{"type":"slider","system":"flow","value":1}', '{"type":"slider","system":"a/b","id":"x","value":1}', '{"type":"slider","system":"flow","id":"sparkle","value":null}']) {
    assert.equal(parseMessage(bad, {}), null, bad);
  }
  assert.deepEqual(parseMessage('{"type":"teachSongs","on":true}', {}), { type: 'teachSongs', on: true });
  assert.equal(parseMessage('{"type":"teachSongs","on":1}', {}), null);
});

test('systems and Auto carry kind and sliders for the page', () => {
  const ctx = real();
  const flow = ctx.loop.systems.find(({ id }) => id === 'flow');
  assert.equal(flow.kind, 'dependent');
  assert.ok(flow.sliders.length >= 2);
  assert.equal(ctx.loop.systems.find(({ id }) => id === 'legacy').kind, 'independent');
  assert.equal(ctx.loop.auto.kind, 'independent');
  assert.ok(ctx.loop.auto.sliders.length >= 2);
  ctx.loop.stop();
});

test('a slider is clamped, saved, reaches the system and is broadcast; unknown ones are ignored', () => {
  const ctx = real();
  const seen = [];
  ctx.loop.on('sliders', (v) => seen.push(v));
  ctx.loop.setSlider('flow', 'sparkle', 99);
  assert.equal(ctx.loop.store.data.systemSliders.flow.sparkle, 2);
  assert.equal(ctx.loop.show.engines.flow.sliderValues.sparkle, 2);
  ctx.loop.setSlider('flow', 'nope', 1);
  ctx.loop.setSlider('nope', 'sparkle', 1);
  ctx.loop.setSlider('flow', 'glow', NaN);
  assert.deepEqual(ctx.loop.systemSliders, { flow: { sparkle: 2 } });
  assert.equal(seen.length, 1);
  ctx.loop.setSlider('auto', 'switchGap', 30);
  assert.equal(ctx.loop.system.picker.w.partGap, 30);
  ctx.loop.stop();
});

test('saved sliders are checked against the configs when the show starts', () => {
  const store = makeStore({ systemSliders: { flow: { sparkle: 50, bogus: 1 }, ghost: { x: 1 }, auto: { margin: 1.2 } } });
  const ctx = real({ store });
  assert.deepEqual(ctx.loop.systemSliders, { flow: { sparkle: 2 }, auto: { margin: 1.2 } });
  assert.equal(ctx.loop.show.engines.flow.sliderValues.sparkle, 2);
  assert.equal(ctx.loop.system.picker.w.margin, 1.2);
  ctx.loop.stop();
});

test('the store defaults to teachSongs off and clean sliders', () => {
  const dir = mkdtempSync(join(tmpdir(), 'cfg-'));
  try {
    assert.equal(loadStore(join(dir, 's.json')).data.teachSongs, false);
    writeFileSync(join(dir, 'a.json'), JSON.stringify({ teachSongs: true, systemSliders: { flow: { sparkle: 1, x: 'y' }, '../bad': { a: 1 }, z: 5 } }));
    const { data } = loadStore(join(dir, 'a.json'));
    assert.equal(data.teachSongs, true);
    assert.deepEqual(data.systemSliders, { flow: { sparkle: 1 } });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('with teachSongs off, pads play live but nothing is saved to song memory', () => {
  for (const teach of [false, true]) {
    const memory = new FakeMemory();
    const nowPlaying = new FakeNowPlaying();
    nowPlaying.current = { key: 'a', duration: 200 };
    const ctx = makeLoop({ memory, nowPlaying, store: makeStore({ teachSongs: teach }) });
    ctx.loop.pad({}, 'drop', true);
    ctx.loop.notDrop();
    assert.ok(ctx.show().padCalls().some(([name]) => name === 'drop'), 'the pad still plays');
    assert.equal(memory.drops.length, teach ? 1 : 0);
    assert.equal(memory.removed.length, teach ? 1 : 0);
    ctx.loop.stop();
  }
  const ctx = makeLoop();
  ctx.loop.setTeachSongs(false);
  assert.equal(ctx.loop.state().teachSongs, false);
  ctx.loop.setTeachSongs(true);
  assert.equal(ctx.loop.state().teachSongs, true);
  ctx.loop.stop();
});

test('defaults cover every setting the page can reset', () => {
  const ctx = makeLoop();
  const { defaults } = ctx.loop;
  ctx.loop.stop();
  assert.equal(defaults.show.theme, 'neon');
  assert.equal(defaults.show.strobeShape, 'auto');
  assert.deepEqual(Object.keys(defaults).sort(), ['delay', 'powerLimit', 'sensitivity', 'show', 'teachSongs', 'timing']);
  assert.equal(defaults.sensitivity, 0.5);
  assert.equal(defaults.teachSongs, false);
  assert.ok(defaults.delay.seconds > 0);
});

test('the version is package version plus commit, "+dirty" when changed, "unknown" without git', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ver-'));
  try {
    writeFileSync(join(dir, 'package.json'), '{"version":"2.0.0"}');
    const git = (status) => (args) => (args[0] === 'rev-parse' ? 'abc1234\n' : status);
    assert.equal(readVersion(dir, { run: git('') }), '2.0.0+abc1234');
    assert.equal(readVersion(dir, { run: git(' M x.js\n') }), '2.0.0+abc1234+dirty');
    assert.equal(readVersion(dir, { run: () => { throw new Error('no git'); } }), 'unknown');
    assert.match(readVersion(join(import.meta.dirname, '..', '..', '..')), /^\d+\.\d+\.\d+\+[0-9a-f]+/);
    const file = join(dir, 'event-log.txt');
    const log = new EventLog({ file, version: '2.0.0+abc1234' });
    assert.match(log.lines[0], /---- Started 2\.0\.0\+abc1234, /);
    log.stop();
    assert.match(readFileSync(file, 'utf8'), /---- Started 2\.0\.0\+abc1234/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
