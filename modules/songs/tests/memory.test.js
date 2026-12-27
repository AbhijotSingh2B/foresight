import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SongMemory } from '../memory.js';

const opened = [];
function open(...args) {
  const memory = new SongMemory(...args);
  opened.push(memory);
  return memory;
}

const KEY = 'artist|title|200';

let dir;
let file;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'songs-memory-'));
  file = path.join(dir, 'nested', 'songs.json');
});

afterEach(() => {
  for (const memory of opened.splice(0)) memory.flush();
  fs.rmSync(dir, { recursive: true, force: true });
});

function readSaved() {
  return JSON.parse(fs.readFileSync(file, 'utf8')).songs;
}

describe('persistence', () => {
  test('creates the folder and file on flush', () => {
    const memory = open(file);
    memory.addPlay(KEY);
    memory.flush();
    assert.equal(readSaved()[KEY].plays, 1);
  });

  test('data survives a restart', () => {
    const memory = open(file);
    memory.addPlay(KEY);
    memory.recordTempo(KEY, 128);
    memory.flush();
    const reloaded = open(file).get(KEY);
    assert.equal(reloaded.plays, 1);
    assert.equal(reloaded.bpm, 128);
  });

  test('leaves no temp file behind after saving', () => {
    const memory = open(file);
    memory.addPlay(KEY);
    memory.flush();
    assert.deepEqual(fs.readdirSync(path.dirname(file)), ['songs.json']);
  });

  test('what the show learnt waits 30 seconds; what the owner chose is saved within 2', (t) => {
    const waits = [];
    t.mock.method(globalThis, 'setTimeout', (fn, ms) => { waits.push(ms); return {}; });
    const memory = open(file);
    memory.addPlay(KEY);
    memory.recordTempo(KEY, 128);
    memory.recordDrop(KEY, 30);
    assert.deepEqual(waits, [30_000]);
    memory.setSystem(KEY, 'club');
    assert.deepEqual(waits, [30_000, 2000]);
    memory.addPlay(KEY);
    assert.deepEqual(waits, [30_000, 2000]);
    for (const choose of [(m) => m.recordDrop(KEY, 60, { manual: true }), (m) => m.removeDropNear(KEY, 60)]) {
      choose(open(file));
      assert.equal(waits.pop(), 2000);
    }
  });

  test('every kind of change reaches the file, also in a song that was saved before', () => {
    const memory = open(file);
    const other = 'q"uote|title|100';
    const after = (change) => { change(); memory.flush(); return readSaved(); };
    after(() => { memory.addPlay(other); memory.addPlay(KEY); });
    assert.equal(after(() => memory.recordTempo(KEY, 128))[KEY].bpm, 128);
    assert.equal(after(() => memory.recordDrop(KEY, 30))[KEY].drops.length, 1);
    assert.deepEqual(after(() => memory.removeDropNear(KEY, 30))[KEY].rejected, [30]);
    assert.equal(after(() => memory.saveMap(KEY, { drops: [], coverage: 1 }))[KEY].map.coverage, 1);
    assert.equal(after(() => memory.setSystem(KEY, 'club'))[KEY].system, 'club');
    const saved = after(() => memory.setSystem(KEY, null));
    assert.equal(saved[KEY].system, null);
    assert.equal(saved[other].plays, 1);
  });

  test('flush writes pending changes immediately', () => {
    const memory = open(file);
    memory.addPlay(KEY);
    memory.flush();
    assert.equal(readSaved()[KEY].plays, 1);
  });

  test('keeps a corrupt file aside instead of overwriting it', () => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, '{not json');
    const memory = open(file, { now: () => 42 });
    assert.equal(memory.get(KEY), null);
    assert.equal(fs.readFileSync(`${file}.corrupt-42`, 'utf8'), '{not json');
    assert.equal(fs.existsSync(file), false);
  });

  test('treats a file with the wrong shape as corrupt', () => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ songs: { [KEY]: { plays: 'many' } } }));
    open(file, { now: () => 7 });
    assert.ok(fs.existsSync(`${file}.corrupt-7`));
  });

  test('a song called __proto__ works and does not touch the prototype', () => {
    const memory = open(file);
    memory.addPlay('__proto__');
    memory.recordDrop('__proto__', 10, { manual: true });
    memory.flush();
    const reloaded = open(file);
    assert.equal(reloaded.get('__proto__').plays, 1);
    assert.equal(reloaded.nextDrop('__proto__', 9).in, 1);
    assert.equal({}.plays, undefined);
    assert.equal(Object.prototype.plays, undefined);
  });
});

describe('recordDrop', () => {
  test('ignores null, negative, NaN and infinite positions', () => {
    const memory = open(file);
    for (const position of [null, -1, NaN, Infinity, undefined, '5']) {
      memory.recordDrop(KEY, position);
    }
    assert.equal(memory.get(KEY), null);
  });

  test('merges drops within 0.75 s by averaging', () => {
    const memory = open(file);
    memory.recordDrop(KEY, 60);
    memory.recordDrop(KEY, 60.5);
    const [drop] = memory.get(KEY).drops;
    assert.equal(memory.get(KEY).drops.length, 1);
    assert.equal(drop.at, 60.25);
    assert.equal(drop.seen, 2);
  });

  test('weights the average by seen', () => {
    const memory = open(file);
    memory.recordDrop(KEY, 60);
    memory.recordDrop(KEY, 60);
    memory.recordDrop(KEY, 60);
    memory.recordDrop(KEY, 60.6);
    const [drop] = memory.get(KEY).drops;
    assert.equal(drop.seen, 4);
    assert.ok(Math.abs(drop.at - 60.15) < 1e-9);
  });

  test('keeps drops more than 0.75 s apart separate', () => {
    const memory = open(file);
    memory.recordDrop(KEY, 60);
    memory.recordDrop(KEY, 61);
    assert.equal(memory.get(KEY).drops.length, 2);
  });

  test('a manual drop wins over an automatic one nearby', () => {
    const memory = open(file);
    memory.recordDrop(KEY, 60);
    memory.recordDrop(KEY, 60.5, { manual: true });
    memory.recordDrop(KEY, 60.2);
    const drops = memory.get(KEY).drops;
    assert.equal(drops.length, 1);
    assert.equal(drops[0].at, 60.5);
    assert.equal(drops[0].manual, true);
  });

  test('an automatic drop never replaces a manual one', () => {
    const memory = open(file);
    memory.recordDrop(KEY, 60, { manual: true });
    memory.recordDrop(KEY, 60.3);
    assert.deepEqual(memory.get(KEY).drops, [{ at: 60, seen: 1, manual: true }]);
  });
});

describe('nextDrop', () => {
  test('uses only manual drops or drops seen at least twice', () => {
    const memory = open(file);
    memory.recordDrop(KEY, 50);
    assert.equal(memory.nextDrop(KEY, 40), null);
    memory.recordDrop(KEY, 50);
    assert.deepEqual(memory.nextDrop(KEY, 40), { in: 10 });
  });

  test('returns the nearest drop from 0.4 s ago onwards', () => {
    const memory = open(file);
    memory.recordDrop(KEY, 30, { manual: true });
    memory.recordDrop(KEY, 80, { manual: true });
    memory.recordDrop(KEY, 100, { manual: true });
    assert.deepEqual(memory.nextDrop(KEY, 30.25), { in: -0.25 });
    assert.deepEqual(memory.nextDrop(KEY, 30.5), { in: 49.5 });
    assert.deepEqual(memory.nextDrop(KEY, 79), { in: 1 });
  });

  test('ignores drops more than 0.4 s ago', () => {
    const memory = open(file);
    memory.recordDrop(KEY, 30, { manual: true });
    assert.equal(memory.nextDrop(KEY, 30.5), null);
  });

  test('returns null for unknown songs and invalid positions', () => {
    const memory = open(file);
    assert.equal(memory.nextDrop(KEY, 10), null);
    memory.recordDrop(KEY, 30, { manual: true });
    assert.equal(memory.nextDrop(KEY, -1), null);
    assert.equal(memory.nextDrop(KEY, NaN), null);
  });
});

describe('removeDropNear', () => {
  test('removes drops within 3 s and keeps further ones', () => {
    const memory = open(file);
    memory.recordDrop(KEY, 50, { manual: true });
    memory.recordDrop(KEY, 54, { manual: true });
    memory.recordDrop(KEY, 56, { manual: true });
    memory.removeDropNear(KEY, 52);
    assert.deepEqual(memory.get(KEY).drops.map((d) => d.at), [56]);
  });

  test('blocks automatic detection within 1 s of a rejection', () => {
    const memory = open(file);
    memory.removeDropNear(KEY, 100);
    memory.recordDrop(KEY, 100.8);
    memory.recordDrop(KEY, 99.2);
    assert.equal(memory.get(KEY).drops.length, 0);
  });

  test('allows automatic detection more than 1 s from a rejection', () => {
    const memory = open(file);
    memory.removeDropNear(KEY, 100);
    memory.recordDrop(KEY, 101.5);
    assert.equal(memory.get(KEY).drops.length, 1);
  });

  test('a manual drop is not blocked by a rejection', () => {
    const memory = open(file);
    memory.removeDropNear(KEY, 100);
    memory.recordDrop(KEY, 100.4, { manual: true });
    assert.equal(memory.get(KEY).drops.length, 1);
  });

  test('ignores invalid positions', () => {
    const memory = open(file);
    memory.removeDropNear(KEY, -5);
    assert.equal(memory.get(KEY), null);
  });
});

describe('tempo and plays', () => {
  test('recordTempo stores a valid bpm and ignores invalid ones', () => {
    const memory = open(file);
    memory.recordTempo(KEY, 0);
    assert.equal(memory.get(KEY), null);
    memory.recordTempo(KEY, 140);
    memory.recordTempo(KEY, -3);
    assert.equal(memory.get(KEY).bpm, 140);
  });

  test('addPlay counts one play per call', () => {
    const memory = open(file);
    memory.addPlay(KEY);
    memory.addPlay(KEY);
    assert.equal(memory.get(KEY).plays, 2);
  });
});

describe('saveMap', () => {
  const map = (coverage, drops = [{ at: 70, strength: 1 }]) => ({ version: 1, duration: 200, coverage, bpm: null, beats: null, drops, sections: [], energy: [] });

  test('stores the map as given and returns it from get', () => {
    const memory = open(file);
    const stored = map(0.9);
    memory.saveMap(KEY, stored);
    assert.equal(memory.get(KEY).map, stored);
  });

  test('persists the map across a restart', () => {
    const memory = open(file);
    memory.saveMap(KEY, map(0.95));
    memory.flush();
    assert.deepEqual(open(file).get(KEY).map, map(0.95));
  });

  test('ignores a null map or one without a drops array', () => {
    const memory = open(file);
    memory.saveMap(KEY, null);
    memory.saveMap(KEY, { coverage: 1 });
    assert.equal(memory.get(KEY), null);
  });

  test('ignores a map without a finite coverage', () => {
    const memory = open(file);
    memory.saveMap(KEY, map(NaN));
    assert.equal(memory.get(KEY), null);
  });

  test('replaces an older map only if coverage is at least 0.9 times the old one', () => {
    const memory = open(file);
    memory.saveMap(KEY, map(1, [{ at: 70, strength: 1 }]));
    memory.saveMap(KEY, map(0.89, [{ at: 99, strength: 1 }]));
    assert.equal(memory.get(KEY).map.drops[0].at, 70);
    memory.saveMap(KEY, map(0.9, [{ at: 99, strength: 1 }]));
    assert.equal(memory.get(KEY).map.drops[0].at, 99);
  });

  test('nextDrop uses map drops instead of live auto drops', () => {
    const memory = open(file);
    memory.recordDrop(KEY, 50);
    memory.recordDrop(KEY, 50);
    memory.saveMap(KEY, map(1));
    assert.deepEqual(memory.nextDrop(KEY, 40), { in: 30 });
  });

  test('map drops do not need to be seen twice', () => {
    const memory = open(file);
    memory.saveMap(KEY, map(1, [{ at: 70, strength: 1 }]));
    assert.deepEqual(memory.nextDrop(KEY, 40), { in: 30 });
  });

  test('nextDrop still includes manual drops when a map exists', () => {
    const memory = open(file);
    memory.saveMap(KEY, map(1, [{ at: 70, strength: 1 }]));
    memory.recordDrop(KEY, 60, { manual: true });
    assert.deepEqual(memory.nextDrop(KEY, 40), { in: 20 });
  });

  test('a manual drop within 0.75 s of a map drop yields to the map position', () => {
    const memory = open(file);
    memory.saveMap(KEY, map(1, [{ at: 60.5, strength: 1 }]));
    memory.recordDrop(KEY, 60, { manual: true });
    assert.deepEqual(memory.nextDrop(KEY, 59.75), { in: 0.75 });
  });

  test('a map drop within 1 s of a rejection is skipped', () => {
    const memory = open(file);
    memory.saveMap(KEY, map(1, [{ at: 70, strength: 1 }, { at: 80, strength: 1 }]));
    memory.removeDropNear(KEY, 70.5);
    assert.deepEqual(memory.nextDrop(KEY, 40), { in: 40 });
  });

  test('a map drop more than 1 s from a rejection is kept', () => {
    const memory = open(file);
    memory.saveMap(KEY, map(1, [{ at: 70, strength: 1 }]));
    memory.removeDropNear(KEY, 71.5);
    assert.deepEqual(memory.nextDrop(KEY, 40), { in: 30 });
  });
});

describe('song cap', () => {
  test('keeps 2000 songs and removes the least recently used', (t) => {
    let clock = 0;
    const memory = open(file, { now: () => clock });
    for (let i = 0; i < 2000; i += 1) {
      clock = i + 1;
      memory.addPlay(`song-${i}`);
    }
    clock = 5000;
    memory.addPlay('song-0');
    clock = 6000;
    memory.addPlay('new-song');
    memory.flush();

    const saved = readSaved();
    assert.equal(Object.keys(saved).length, 2000);
    assert.ok(saved['song-0']);
    assert.equal(saved['song-1'], undefined);
    assert.ok(saved['new-song']);
  });
});

describe('remembered system', () => {
  test('defaults to null and survives a restart', () => {
    const memory = open(file);
    memory.addPlay(KEY);
    assert.equal(memory.get(KEY).system, null);
    memory.setSystem(KEY, 'drums');
    assert.equal(memory.get(KEY).system, 'drums');
    memory.flush();
    assert.equal(open(file).get(KEY).system, 'drums');
  });

  test('null forgets it, and forgetting an unknown song makes nothing', () => {
    const memory = open(file);
    memory.setSystem(KEY, 'club');
    memory.setSystem(KEY, null);
    assert.equal(memory.get(KEY).system, null);
    memory.setSystem('nobody', null);
    assert.equal(memory.get('nobody'), null);
  });

  test('ignores ids that are not plain words', () => {
    const memory = open(file);
    for (const id of [5, {}, '', 'Drums', '../x', 'a'.repeat(40), 'auto flow']) memory.setSystem(KEY, id);
    assert.equal(memory.get(KEY), null);
  });

  test('old song files load unchanged and read as no system', () => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const old = { bpm: 120, plays: 3, drops: [], rejected: [], map: null, lastUsed: 5 };
    fs.writeFileSync(file, JSON.stringify({ songs: { [KEY]: old } }));
    const memory = open(file);
    assert.equal(memory.get(KEY).system, null);
    assert.equal(memory.get(KEY).plays, 3);
    memory.flush();
    assert.deepEqual(readSaved()[KEY], old);
  });

  test('a garbage system in a file reads as none', () => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ songs: { [KEY]: { plays: 1, drops: [], rejected: [], map: null, lastUsed: 1, system: 42 } } }));
    assert.equal(open(file).get(KEY).system, null);
  });

  test('trimming old songs keeps songs with a remembered system', () => {
    let clock = 0;
    const memory = open(file, { now: () => clock });
    clock = 1;
    memory.setSystem('oldest', 'flow');
    for (let i = 0; i < 2100; i += 1) {
      clock = i + 2;
      memory.addPlay(`song-${i}`);
    }
    memory.flush();
    const saved = readSaved();
    assert.equal(Object.keys(saved).length, 2000);
    assert.equal(saved.oldest.system, 'flow');
    assert.equal(saved['song-0'], undefined);
  });

  test('when every song has a system, the least recently used goes', () => {
    let clock = 0;
    const memory = open(file, { now: () => clock });
    for (let i = 0; i < 2001; i += 1) {
      clock = i + 1;
      memory.setSystem(`song-${i}`, 'club');
    }
    memory.flush();
    const saved = readSaved();
    assert.equal(Object.keys(saved).length, 2000);
    assert.equal(saved['song-0'], undefined);
    assert.ok(saved['song-2000']);
  });
});
