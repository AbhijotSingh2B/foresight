import { test, describe, mock } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { NowPlaying, DEMO_TITLE } from '../now-playing.js';
import { readFileSync } from 'node:fs';

function fakeSpawn() {
  const children = [];
  const spawn = mock.fn((file, args, options) => {
    const child = new EventEmitter();
    child.stdout = Object.assign(new EventEmitter(), { setEncoding() {} });
    child.kill = mock.fn(() => {});
    child.file = file;
    child.args = args;
    child.options = options;
    children.push(child);
    return child;
  });
  return { spawn, children };
}

function send(child, lines) {
  for (const line of lines) child.stdout.emit('data', `${line}\n`);
}

function info(overrides = {}) {
  return {
    title: 'Title',
    artist: 'Artist',
    playing: true,
    position: 30,
    duration: 200,
    updatedAt: 1_000_000,
    ...overrides,
  };
}

function setup() {
  const fake = fakeSpawn();
  const player = new NowPlaying({ spawn: fake.spawn, script: 'C:/watch.ps1' });
  const changes = [];
  player.on('change', (song) => changes.push(song));
  return { ...fake, player, changes };
}

describe('process', () => {
  test('starts PowerShell with an argument array and no shell', () => {
    const { spawn, children, player } = setup();
    player.start();
    const [child] = children;
    assert.equal(spawn.mock.callCount(), 1);
    assert.equal(child.file, 'powershell.exe');
    assert.deepEqual(child.args.slice(0, 5), ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File']);
    assert.equal(child.args[5], 'C:/watch.ps1');
    assert.deepEqual(child.args.slice(6), ['-ParentId', String(process.pid)]);
    assert.equal(child.options.shell, undefined);
    player.stop();
  });

  test('the default script is watch.ps1 next to the module', async () => {
    const { existsSync } = await import('node:fs');
    const { fileURLToPath } = await import('node:url');
    const script = fileURLToPath(new URL('../watch.ps1', import.meta.url));
    assert.ok(existsSync(script));
  });

  test('restarts a dead script with backoff', (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const { spawn, children, player } = setup();
    player.start();
    children[0].emit('exit', 1);
    t.mock.timers.tick(999);
    assert.equal(spawn.mock.callCount(), 1);
    t.mock.timers.tick(1);
    assert.equal(spawn.mock.callCount(), 2);

    children[1].emit('exit', 1);
    t.mock.timers.tick(1999);
    assert.equal(spawn.mock.callCount(), 2);
    t.mock.timers.tick(1);
    assert.equal(spawn.mock.callCount(), 3);
    player.stop();
  });

  test('a valid line resets the backoff', (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const { spawn, children, player } = setup();
    player.start();
    children[0].emit('exit', 1);
    t.mock.timers.tick(1000);
    send(children[1], ['null']);
    children[1].emit('exit', 1);
    t.mock.timers.tick(1000);
    assert.equal(spawn.mock.callCount(), 3);
    player.stop();
  });

  test('stop kills the script, clears the song and does not restart', (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const { spawn, children, player, changes } = setup();
    player.start();
    send(children[0], [JSON.stringify(info())]);
    player.stop();
    assert.equal(children[0].kill.mock.callCount(), 1);
    assert.equal(player.current, null);
    assert.equal(changes.at(-1), null);
    children[0].emit('exit', 0);
    t.mock.timers.tick(60000);
    assert.equal(spawn.mock.callCount(), 1);
  });

  test('an error event counts as the script dying', (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const { spawn, children, player } = setup();
    player.start();
    children[0].emit('error', new Error('spawn failed'));
    children[0].emit('exit', 1);
    t.mock.timers.tick(1000);
    assert.equal(spawn.mock.callCount(), 2);
    player.stop();
  });
});

describe('current song', () => {
  test('builds the key from normalised artist, title and rounded duration', () => {
    const { children, player } = setup();
    player.start();
    send(children[0], [JSON.stringify(info({ artist: '  The  ARTIST ', title: 'Some Title', duration: 180.4 }))]);
    assert.equal(player.current.key, 'the artist|some title|180');
    player.stop();
  });

  test('ignores invalid JSON lines', () => {
    const { children, player } = setup();
    player.start();
    send(children[0], ['not json', '{"title":', '']);
    assert.equal(player.current, null);
    player.stop();
  });

  test('a null line means nothing is playing', () => {
    const { children, player, changes } = setup();
    player.start();
    send(children[0], [JSON.stringify(info()), 'null']);
    assert.equal(player.current, null);
    assert.deepEqual(changes.map((song) => song?.key), ['artist|title|200', undefined]);
    player.stop();
  });

  test('emits change for a new song, not for every update', () => {
    const { children, player, changes } = setup();
    player.start();
    send(children[0], [
      JSON.stringify(info({ updatedAt: 1000 })),
      JSON.stringify(info({ position: 31, updatedAt: 2000 })),
      JSON.stringify(info({ position: 32, updatedAt: 3000 })),
      JSON.stringify(info({ title: 'Next', updatedAt: 4000 })),
    ]);
    assert.equal(changes.length, 2);
    assert.equal(changes[1].title, 'Next');
    player.stop();
  });

  test('emits change on play and pause, but not otherwise', () => {
    const { children, player, changes } = setup();
    player.start();
    send(children[0], [
      JSON.stringify(info({ updatedAt: 1000 })),
      JSON.stringify(info({ playing: false, updatedAt: 2000 })),
      JSON.stringify(info({ playing: false, updatedAt: 3000 })),
      JSON.stringify(info({ playing: true, updatedAt: 4000 })),
    ]);
    assert.equal(changes.length, 3);
    assert.deepEqual(changes.map((song) => song.playing), [true, false, true]);
    player.stop();
  });
});

describe('positionAt', () => {
  test('projects the reported position forward while playing', () => {
    const { children, player } = setup();
    player.start();
    send(children[0], [JSON.stringify(info({ position: 30, updatedAt: 1_000_000 }))]);
    assert.equal(player.positionAt(1_002_000), 32);
    player.stop();
  });

  test('holds the reported position while paused', () => {
    const { children, player } = setup();
    player.start();
    send(children[0], [JSON.stringify(info({ playing: false, position: 30, updatedAt: 1_000_000 }))]);
    assert.equal(player.positionAt(1_005_000), 30);
    player.stop();
  });

  test('clamps to the duration', () => {
    const { children, player } = setup();
    player.start();
    send(children[0], [JSON.stringify(info({ position: 198, duration: 200, updatedAt: 1_000_000 }))]);
    assert.equal(player.positionAt(1_010_000), 200);
    player.stop();
  });

  test('returns null when the duration is 0', () => {
    const { children, player } = setup();
    player.start();
    send(children[0], [JSON.stringify(info({ duration: 0 }))]);
    assert.equal(player.positionAt(1_000_000), null);
    player.stop();
  });

  test('returns null when the position is unknown', () => {
    const { children, player } = setup();
    player.start();
    send(children[0], [JSON.stringify(info({ position: null }))]);
    assert.equal(player.positionAt(1_000_000), null);
    player.stop();
  });

  test('returns null when there is no song', () => {
    const { player } = setup();
    assert.equal(player.positionAt(1_000_000), null);
  });

  test('ignores forward or backward jitter under 0.5 s', () => {
    const { children, player } = setup();
    player.start();
    send(children[0], [JSON.stringify(info({ position: 30, updatedAt: 1_000_000 }))]);
    send(children[0], [JSON.stringify(info({ position: 30.7, updatedAt: 1_001_000 }))]);
    assert.equal(player.positionAt(1_001_000), 31);
    send(children[0], [JSON.stringify(info({ position: 31.9, updatedAt: 1_002_000 }))]);
    assert.equal(player.positionAt(1_002_000), 32);
    player.stop();
  });

  test('accepts a real seek', () => {
    const { children, player } = setup();
    player.start();
    send(children[0], [JSON.stringify(info({ position: 30, updatedAt: 1_000_000 }))]);
    send(children[0], [JSON.stringify(info({ position: 100, updatedAt: 1_001_000 }))]);
    assert.equal(player.positionAt(1_001_000), 100);
    player.stop();
  });

  test('a seek does not emit change', () => {
    const { children, player, changes } = setup();
    player.start();
    send(children[0], [JSON.stringify(info({ position: 30, updatedAt: 1_000_000 }))]);
    send(children[0], [JSON.stringify(info({ position: 120, updatedAt: 1_001_000 }))]);
    assert.equal(changes.length, 1);
    player.stop();
  });
});

test('an advert is shown but has no position, so nothing about it is remembered', () => {
  const { children, player } = setup();
  player.start();
  send(children[0], [JSON.stringify(info({ title: 'Advert', duration: 15, position: 3 }))]);
  assert.equal(player.current.title, 'Advert');
  assert.equal(player.current.clip, true);
  assert.equal(player.positionAt(1_000_000), null);
  send(children[0], [JSON.stringify(info())]);
  assert.equal(player.current.clip, false);
  assert.equal(player.positionAt(1_000_000), 30);
  player.stop();
});

describe('playback control', () => {
  function withStdin() {
    const fake = setup();
    fake.player.start();
    const [child] = fake.children;
    const written = [];
    child.stdin = Object.assign(new EventEmitter(), { writable: true, destroyed: false, write: (text) => written.push(text) });
    return { ...fake, child, written };
  }

  test('maps toggle and next to one command line each', () => {
    const { player, child, written } = withStdin();
    send(child, [JSON.stringify(info({ updatedAt: Date.now() }))]);
    assert.equal(player.control('toggle'), 'toggle');
    assert.equal(player.control('next'), 'next');
    assert.deepEqual(written, ['toggle\n', 'next\n']);
  });

  test('back restarts the song when more than 3 s in, otherwise goes to the previous track', () => {
    const { player, child, written } = withStdin();
    send(child, [JSON.stringify(info({ position: 30, updatedAt: Date.now(), seekable: true }))]);
    assert.equal(player.control('back'), 'seek 0');
    send(child, [JSON.stringify(info({ position: 2, updatedAt: Date.now() + 5000, seekable: true }))]);
    assert.equal(player.control('back'), 'prev');
    assert.deepEqual(written, ['seek 0\n', 'prev\n']);
  });

  test('seek sends 100 ns ticks, clamps to the song, and refuses when the player cannot seek', () => {
    const { player, child, written } = withStdin();
    const seeks = [];
    player.on('seek', (s) => seeks.push(s));
    send(child, [JSON.stringify(info({ updatedAt: Date.now() }))]);
    assert.equal(player.control('seek', 12.5), 'seek 125000000');
    assert.equal(player.control('seek', 9999), 'seek 2000000000');
    assert.equal(player.control('seek', Number.NaN), null);
    assert.equal(seeks.length, 2);
    assert.equal(seeks[0].manual, true);
    assert.equal(written.length, 2);
    send(child, [JSON.stringify(info({ updatedAt: Date.now() + 100, seekable: false, title: 'Other' }))]);
    assert.equal(player.current.seekable, false);
    assert.equal(player.control('seek', 5), null);
  });

  test('a seek updates the position at once and a stale report right after is ignored', () => {
    const { player, child } = withStdin();
    const t = Date.now();
    send(child, [JSON.stringify(info({ position: 100, updatedAt: t }))]);
    player.control('seek', 10);
    assert.ok(Math.abs(player.positionAt(Date.now()) - 10) < 0.5);
    send(child, [JSON.stringify(info({ position: 101, updatedAt: t + 500 }))]);
    assert.ok(player.current.position < 20);
    send(child, [JSON.stringify(info({ position: 10.4, updatedAt: Date.now() }))]);
    assert.ok(Math.abs(player.current.position - 10.4) < 0.6);
  });

  test('a jump in the reported position is a seek; normal playback is not', () => {
    const { child, player } = withStdin();
    const seeks = [];
    player.on('seek', (s) => seeks.push(s));
    send(child, [JSON.stringify(info({ position: 30, updatedAt: 1_000_000 }))]);
    send(child, [JSON.stringify(info({ position: 35, updatedAt: 1_005_000 }))]);
    assert.equal(seeks.length, 0);
    send(child, [JSON.stringify(info({ position: 80, updatedAt: 1_006_000 }))]);
    assert.deepEqual(seeks, [{ position: 80, key: player.current.key, manual: false }]);
  });

  test('sends nothing without a song or a watcher', () => {
    const { player } = setup();
    assert.equal(player.control('toggle'), null);
  });
});

describe('album, source and cover art', () => {
  const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(30, 5)]);
  const artLine = (bytes, title = 'Title', artist = 'Artist') => JSON.stringify({ art: bytes.toString('base64'), title, artist });

  test('the song has album, source pc and art null until an image arrives', () => {
    const { children, player } = setup();
    player.start();
    send(children[0], [JSON.stringify(info({ album: 'Album' }))]);
    assert.equal(player.current.album, 'Album');
    assert.equal(player.current.source, 'pc');
    assert.equal(player.current.art, null);
    player.stop();
  });

  test('an art line for the current song is kept, checked and served; one for another song is ignored', () => {
    const { children, player } = setup();
    player.start();
    send(children[0], [JSON.stringify(info()), artLine(jpeg, 'Other')]);
    assert.equal(player.current.art, null);
    send(children[0], [artLine(jpeg)]);
    assert.match(player.current.art, /^\/art\/[0-9a-f]{16}$/);
    assert.deepEqual(player.artFor(player.current.art.slice(5)).bytes, jpeg);
    send(children[0], [JSON.stringify(info())]);
    assert.ok(player.current.art, 'kept on the next poll');
    send(children[0], [JSON.stringify(info({ title: 'Next' }))]);
    assert.equal(player.current.art, null);
    player.stop();
  });

  test('a non-image art line is dropped', () => {
    const { children, player } = setup();
    player.start();
    send(children[0], [JSON.stringify(info()), artLine(Buffer.from('<html>not an image</html>'))]);
    assert.equal(player.current.art, null);
    player.stop();
  });

  test('an external player starts no process and takes snapshots through feed()', () => {
    const fake = fakeSpawn();
    const player = new NowPlaying({ spawn: fake.spawn, external: true, source: 'airplay' });
    player.start();
    player.feed(info());
    assert.equal(fake.spawn.mock.callCount(), 0);
    assert.equal(player.current.source, 'airplay');
    assert.equal(player.control('next'), null);
  });
});

test('the page\'s own demo track is shown but never remembered', () => {
  const { children, player } = setup();
  player.start();
  send(children[0], [JSON.stringify(info({ title: DEMO_TITLE, artist: '', duration: 60, position: 3 }))]);
  assert.equal(player.current.clip, true);
  assert.equal(player.positionAt(1_000_000), null);
  player.stop();
});

test('the page labels its demo track with the title the player ignores', () => {
  const page = readFileSync(new URL('../../web/js/main.js', import.meta.url), 'utf8');
  assert.ok(page.includes(`'${DEMO_TITLE}'`));
});
