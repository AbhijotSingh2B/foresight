import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { test } from 'node:test';
import { AirPlay, uxplayArgs } from '../index.js';

function rig(options = {}) {
  const spawned = [];
  const timers = [];
  const spawn = (cmd, args, opts) => {
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.pid = 100 + spawned.length;
    child.kill = () => { child.killed = true; };
    child.unref = () => {};
    Object.assign(child, { cmd, args, opts });
    spawned.push(child);
    return child;
  };
  const feeds = [];
  const makeFeed = () => {
    const feed = new EventEmitter();
    feed.lines = [];
    feed.open = () => ['-md', 'M', '-ca', 'C', '-dacp', 'D'];
    feed.close = () => { feed.closed = true; };
    feed.line = (l) => feed.lines.push(l);
    feeds.push(feed);
    return feed;
  };
  const ap = new AirPlay({
    makeFeed,
    exe: 'C:\\x\\uxplay.exe', binDir: 'C:\\x\\bin', spawn, exists: () => true, platform: 'win32',
    setTimer: (fn, ms) => { const t = { fn, ms, unref() {} }; timers.push(t); return t; },
    clearTimer: (t) => { if (t) t.cleared = true; },
    ...options,
  });
  const logs = [];
  ap.on('log', (l) => logs.push(l));
  return { ap, feeds, spawned, timers, logs, uxplays: () => spawned.filter((c) => c.cmd === 'C:\\x\\uxplay.exe') };
}

test('off by default and starts nothing', () => {
  const { ap, spawned } = rig();
  ap.start();
  assert.equal(ap.info().status, 'off');
  assert.equal(spawned.length, 0);
});

test('switching on starts uxplay audio-only with PATH only in the child env', () => {
  const { ap, uxplays, logs } = rig();
  const before = process.env.PATH;
  ap.setOn(true);
  const [child] = uxplays();
  assert.deepEqual(child.args, [...uxplayArgs('Light show'), '-md', 'M', '-ca', 'C', '-dacp', 'D']);
  assert.ok(child.args.includes('-nohold') && child.args.includes('-vs'));
  assert.ok(child.opts.env.PATH.startsWith('C:\\x\\bin;'));
  assert.equal(process.env.PATH, before);
  assert.equal(ap.info().status, 'starting');
  child.stdout.emit('data', 'Initialized server socket(s)\n');
  assert.equal(ap.info().status, 'ready');
  assert.ok(logs.includes('AirPlay receiver on, name Light show'));
});

test('shows who is playing and goes back to ready', () => {
  const { ap, uxplays } = rig();
  ap.setOn(true);
  const [child] = uxplays();
  child.stdout.emit('data', 'Initialized server socket(s)\nconnection request from Abhi iPhone (deviceID = AA:BB)\n');
  assert.equal(ap.info().status, 'playing');
  assert.equal(ap.info().device, 'Abhi iPhone');
  child.stdout.emit('data', '*** ERROR lost connection with client (network problem?)\n');
  assert.equal(ap.info().status, 'ready');
});

test('lines split across chunks are joined', () => {
  const { ap, uxplays } = rig();
  ap.setOn(true);
  uxplays()[0].stderr.emit('data', 'Initialized serv');
  assert.equal(ap.info().status, 'starting');
  uxplays()[0].stderr.emit('data', 'er socket(s)\n');
  assert.equal(ap.info().status, 'ready');
});

test('a crash restarts with growing backoff, and a good start resets it', () => {
  const { ap, uxplays, timers } = rig();
  ap.setOn(true);
  uxplays()[0].emit('exit', 1, null);
  assert.equal(ap.info().status, 'error');
  assert.equal(timers.at(-1).ms, 2000);
  timers.at(-1).fn();
  assert.equal(uxplays().length, 2);
  uxplays()[1].emit('exit', 1, null);
  assert.equal(timers.at(-1).ms, 5000);
  timers.at(-1).fn();
  uxplays()[2].stdout.emit('data', 'Initialized server socket(s)\n');
  uxplays()[2].emit('exit', 1, null);
  assert.equal(timers.at(-1).ms, 2000);
});

test('switching off kills the tree with taskkill and does not restart', () => {
  const { ap, spawned, uxplays, timers } = rig();
  ap.setOn(true);
  const [child] = uxplays();
  ap.setOn(false);
  const kill = spawned.find((c) => c.cmd === 'taskkill');
  assert.deepEqual(kill.args, ['/PID', String(child.pid), '/T', '/F']);
  child.emit('exit', 1, null);
  assert.equal(timers.length, 0);
  assert.equal(ap.info().status, 'off');
});

test('stop on app exit kills the child and cancels a pending retry', () => {
  const { ap, spawned, uxplays, timers } = rig();
  ap.setOn(true);
  uxplays()[0].emit('exit', 1, null);
  const retry = timers.at(-1);
  ap.stop();
  assert.equal(retry.cleared, true);
  ap.setOn(true);
  ap.stop();
  assert.ok(spawned.some((c) => c.cmd === 'taskkill'));
});

test('a missing exe shows Not installed with the path and never spawns', () => {
  const { ap, spawned, logs } = rig({ exists: () => false });
  ap.setOn(true);
  assert.equal(spawned.length, 0);
  assert.equal(ap.info().status, 'missing');
  assert.match(ap.info().problem, /Not installed: C:\\x\\uxplay\.exe/);
  assert.ok(logs.some((l) => /not installed/i.test(l)));
});

test('error lines are logged', () => {
  const { ap, uxplays, logs } = rig();
  ap.setOn(true);
  uxplays()[0].stdout.emit('data', 'ERROR: could not open sink\n');
  assert.match(ap.info().problem, /could not open sink/);
  assert.ok(logs.some((l) => l.startsWith('AirPlay receiver: ')));
});

test('renaming restarts the child; a bad name is refused', () => {
  const { ap, uxplays } = rig();
  ap.setOn(true);
  assert.equal(ap.setName('bad;name&'), false);
  assert.equal(ap.setName('Studio'), true);
  assert.equal(uxplays().length, 2);
  assert.deepEqual(uxplays()[1].args.slice(0, 2), ['-n', 'Studio']);
});

test('saved on setting starts at start()', () => {
  const { ap, uxplays } = rig({ on: true });
  assert.equal(uxplays().length, 0);
  ap.start();
  assert.equal(uxplays().length, 1);
});

test('progress lines end in a bare CR and reach the feed; the sender leaving goes back to ready', () => {
  const { ap, feeds, uxplays } = rig();
  ap.setOn(true);
  const [child] = uxplays();
  child.stdout.emit('data', 'Initialized server socket(s)\nconnection request from Abhi iPhone (iPhone14,2) with deviceID = x\n');
  assert.equal(ap.info().status, 'playing');
  child.stdout.emit('data', 'audio progress (min:sec):   0:01; remaining:   2:00; track length 2:01\raudio progress (min:sec):   0:02; remaining:   1:59; track length 2:01\r');
  assert.equal(feeds[0].lines.filter((l) => l.startsWith('audio progress')).length, 2);
  feeds[0].emit('disconnected');
  assert.equal(ap.info().status, 'ready');
  assert.equal(ap.info().device, '');
});

test('song info and cover art from the feed are re-emitted, and the feed is closed on stop', () => {
  const { ap, feeds, uxplays } = rig();
  const seen = [];
  ap.on('now', (i) => seen.push(['now', i]));
  ap.on('art', (i) => seen.push(['art', i]));
  ap.setOn(true);
  assert.equal(uxplays().length, 1);
  feeds[0].emit('now', { title: 'T' });
  feeds[0].emit('art', Buffer.from([1]));
  assert.deepEqual(seen, [['now', { title: 'T' }], ['art', Buffer.from([1])]]);
  ap.stop();
  assert.equal(feeds[0].closed, true);
});

test('a feed that cannot open only loses song info', () => {
  const { ap, uxplays, logs } = rig({ makeFeed: () => ({ open() { throw new Error('disk full'); }, close() {}, on() {}, removeAllListeners() {} }) });
  ap.setOn(true);
  assert.deepEqual(uxplays()[0].args, uxplayArgs('Light show'));
  assert.ok(logs.some((l) => /song info unavailable/.test(l)));
});

test('route: the sound goes into the cable only when asked, and only a real change restarts', () => {
  const id = '{0.0.0.00000000}.{42efeb85-679f-4fae-9312-8c448dd55975}';
  assert.deepEqual(uxplayArgs('X').slice(4, 6), ['-as', 'wasapisink']);
  assert.equal(uxplayArgs('X', { deviceId: id })[5], `wasapisink device="${id}"`);
  assert.equal(uxplayArgs('X', { deviceId: 'x" ! filesink' })[5], 'wasapisink');
  const { ap, uxplays } = rig({ on: true });
  ap.start();
  assert.equal(ap.setRoute(null), false);
  assert.equal(uxplays().length, 1);
  assert.equal(ap.setRoute({ deviceId: id }), true);
  assert.equal(uxplays().length, 2);
  assert.ok(uxplays()[1].args.includes(`wasapisink device="${id}"`));
  assert.equal(ap.setRoute({ deviceId: id }), false);
  assert.equal(uxplays().length, 2);
  assert.equal(ap.info().route, 'cable');
  ap.setRoute(null);
  assert.equal(uxplays().length, 3);
});

test('route: set while off just remembers it', () => {
  const { ap, uxplays } = rig();
  ap.setRoute({ deviceId: '{0.0.0.00000000}.{42efeb85-679f-4fae-9312-8c448dd55975}' });
  assert.equal(uxplays().length, 0);
  ap.setOn(true);
  assert.ok(uxplays()[0].args.some((a) => a.includes('device=')));
});
