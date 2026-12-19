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
  const ap = new AirPlay({
    exe: 'C:\\x\\uxplay.exe', binDir: 'C:\\x\\bin', spawn, exists: () => true, platform: 'win32',
    setTimer: (fn, ms) => { const t = { fn, ms, unref() {} }; timers.push(t); return t; },
    clearTimer: (t) => { if (t) t.cleared = true; },
    ...options,
  });
  const logs = [];
  ap.on('log', (l) => logs.push(l));
  return { ap, spawned, timers, logs, uxplays: () => spawned.filter((c) => c.cmd === 'C:\\x\\uxplay.exe') };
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
  assert.deepEqual(child.args, uxplayArgs('Light show'));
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
