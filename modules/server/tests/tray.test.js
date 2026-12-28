// The Foresight icon in the system tray: when it opens, what its menu says, and that it does not count as an open page.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { startFakeServer } from '../../web/dev/fake-server.js';
import { LiveHub } from '../live.js';
import { openTray, trayPython, wantsTray } from '../tray.js';
import { makeLoop } from './fakes.js';

const python = join(homedir(), '.venvs', 'wled-lightshow', 'Scripts', 'python.exe');
const skip = process.platform !== 'win32' || !existsSync(python);
const launcher = join(import.meta.dirname, '..', '..', '..', 'launcher');
const py = (code) => new Promise((resolve, reject) => execFile(python, ['-c', `import sys, json; sys.path.insert(0, ${JSON.stringify(launcher)}); import tray\n${code}`], { encoding: 'utf8', timeout: 30_000 }, (err, out) => (err ? reject(err) : resolve(JSON.parse(out)))));

const hello = { systems: [{ id: 'club', name: 'Club' }] };
const state = { song: { title: 'Late', artist: 'Someone' }, wled: { output: true }, system: { choice: 'club' }, volume: { level: 50, ready: true }, delay: { on: false, seconds: 2, ready: true } };
const menu = (said, busy = null) => py(`h, s, b = json.loads(${JSON.stringify(JSON.stringify([hello, said, busy]))})\nprint(json.dumps(tray.menu(h, s, b)))`);
const find = (rows, label) => rows.find((row) => row.label === label);

test('the icon opens for the real show on Windows, and for a test copy only when asked', () => {
  const wants = (args, env = {}, platform = 'win32') => wantsTray({ platform, env, args });
  assert.equal(wants([]), true);
  assert.equal(wants([], {}, 'linux'), false);
  assert.equal(wants(['--no-tray']), false);
  assert.equal(wants([], { SHOW_DATA: 'copy' }), false);
  assert.equal(wants(['--tray'], { SHOW_DATA: 'copy' }), true);
});

test('a tray that cannot open never troubles the show', () => {
  assert.equal(trayPython({ env: {}, home: 'nowhere', exists: () => false }), null);
  const said = [];
  openTray({ root: '.', port: 1, python: null, run: () => assert.fail('nothing to run') });
  openTray({ root: '.', port: 1, python: 'pythonw', run: () => { throw new Error('blocked'); }, log: (line) => said.push(line) });
  assert.deepEqual(said, ['No tray icon: blocked']);
});

test('the menu shows how the show is set, and each row changes one thing', { skip }, async () => {
  const rows = await menu(state);
  assert.deepEqual(rows.filter((row) => row.label).map((row) => row.label), ['Late - Someone', 'Open quick controls', 'Open page', 'Lights on', 'Style', 'Volume', 'Delayed mode', 'Open Foresight', 'Restart show...', 'Stop show...']);
  assert.equal(find(rows, 'Lights on').tick, true);
  assert.deepEqual(find(rows, 'Lights on').action, ['send', { type: 'output', on: false }]);
  assert.deepEqual(find(rows, 'Style').items.map((row) => [row.label, row.tick]), [['Auto', false], ['Club', true]]);
  assert.deepEqual(find(rows, 'Volume').items.filter((row) => row.tick).map((row) => row.label), ['50%']);
  assert.deepEqual(find(rows, 'Delayed mode').action, ['send', { type: 'delay', on: true, seconds: 2 }]);
});

test('the right-click menu can open the panel that a left click opens', { skip }, async () => {
  assert.deepEqual(find(await menu(state), 'Open quick controls').action, ['panel']);
  const opened = await py(`class Icon:
    busy = None
    def open_panel(self): print(json.dumps('panel'))
tray.Tray.do(Icon(), ('panel',))`);
  assert.equal(opened, 'panel');
});

test('the menu leaves out what cannot work now', { skip }, async () => {
  const without = await menu({ ...state, song: null, volume: { level: 50, ready: false }, delay: { on: false, seconds: 2, ready: false } });
  assert.equal(without[0].label, 'Nothing playing');
  assert.equal(find(without, 'Volume'), undefined);
  assert.equal(find(without, 'Delayed mode').enabled, false);
  const silent = await menu(null);
  assert.equal(silent[0].label, 'The show is not answering');
  assert.equal(find(silent, 'Restart show...').enabled, true);
  const busy = await menu(null, 'Restarting the show...');
  assert.equal(busy[0].label, 'Restarting the show...');
  assert.equal(find(busy, 'Stop show...').enabled, false);
});

test('a restart that leaves no show, or a stop that did not stop it, is said out loud', { skip }, async () => {
  const [lost, fine, stuck, stopped] = await py(`print(json.dumps([tray.outcome('--restart', False, ''), tray.outcome('--restart', True, 'late'), tray.outcome('--stop', True, ''), tray.outcome('--stop', False, '')]))`);
  assert.match(lost, /did not start again.*Start show/);
  assert.match(stuck, /still running/);
  assert.deepEqual([fine, stopped], ['', '']);
});

test('after a restart the icon is ready again as soon as the show answers, not when the command ends', { skip }, async () => {
  const [back, ended, stop] = await py(`
def run(flag, ups, ends):
    ups, n = iter(ups), [0]
    def ended():
        n[0] += 1
        return n[0] > ends
    return [tray.came_back(flag, lambda: next(ups), ended, 0), n[0]]
print(json.dumps([run('--restart', [True, False, False, True, True, True], 99), run('--restart', [True, False, False], 3), run('--stop', [True, False, False], 3)]))`);
  assert.deepEqual(back, [true, 4]);
  assert.equal(ended[0], false, 'it ended without the show coming back');
  assert.equal(stop[0], false);
});

test('an icon with older code makes way for the new one; the same code stays', { skip }, async () => {
  const seen = await py(`
sent = []
class Windows:
    answer = 0
    def FindWindowW(self, *a): return 7
    def SendMessageTimeoutW(self, w, m, pid, l, f, t, took): took._obj.value = self.answer; return 1
    def PostMessageW(self, w, message, *a): sent.append(message)
w = tray.user32 = Windows()
def ask(answer):
    w.answer = answer; sent.clear()
    return [tray.hand_over(1, 2), tray.WM_CLOSE in sent]
print(json.dumps([ask(tray.CODE), ask(1), ask(tray.CODE + 4), ask(0), tray.CODE > 1]))`);
  assert.deepEqual(seen, [[true, false], [false, true], [false, true], [false, false], true]);
});

test('a visit reads the state and passes a choice on', { skip }, async () => {
  const server = await startFakeServer({ port: 0 });
  try {
    const choice = await py(`tray.visit(${server.port}, [{'type': 'system', 'id': 'club'}])\nprint(json.dumps(tray.visit(${server.port})[1]['system']['choice']))`);
    assert.equal(choice, 'club');
  } finally {
    server.close();
  }
});

test('the tray does not count as an open page, so no lyrics or covers are looked up for it', () => {
  const ctx = makeLoop();
  const asked = [];
  const lyrics = { on() {}, song: (song) => asked.push(song), current: () => ({}) };
  const covers = { source: 'itunes', on() {}, song: (song) => asked.push(song), current: () => null };
  const hub = new LiveHub({ loop: ctx.loop, phone: { info: () => ({}) }, ledTypes: {}, lyrics, covers, stateEveryMs: 1e6 });
  const join = (page) => hub.attach({ readyState: 1, on() {}, send() {}, ping() {}, terminate() {}, close() {} }, { kind: 'loopback', address: 'here', page });
  try {
    join(false);
    hub.broadcastState();
    assert.equal(asked.length, 0);
    join(true);
    hub.broadcastState();
    assert.equal(asked.length, 2);
  } finally {
    hub.close();
    ctx.loop.stop();
  }
});
