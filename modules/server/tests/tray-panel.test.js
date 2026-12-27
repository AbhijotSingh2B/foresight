// The panel the tray icon opens: what it shows, where it goes, and that its controls reach the show.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { inflateSync } from 'node:zlib';
import { startFakeServer } from '../../web/dev/fake-server.js';

const python = join(homedir(), '.venvs', 'wled-lightshow', 'Scripts', 'python.exe');
const skip = process.platform !== 'win32' || !existsSync(python);
const launcher = join(import.meta.dirname, '..', '..', '..', 'launcher');
const py = (code) => new Promise((resolve, reject) => execFile(python, ['-c', `import sys, json, time; sys.path.insert(0, ${JSON.stringify(launcher)}); import panel, shapes, tray\n${code}`], { encoding: 'utf8', timeout: 40_000 }, (err, out) => (err ? reject(err) : resolve(JSON.parse(out)))));

test('the panel sits beside the taskbar on any edge and never leaves the screen', { skip }, async () => {
  const spots = await py(`
size = (320, 360)
print(json.dumps([
  panel.place((1500, 1050), (0, 0, 1920, 1020), size, 12),   # taskbar below
  panel.place((1900, 1050), (0, 0, 1920, 1020), size, 12),   # icon in the corner
  panel.place((1500, 20), (0, 48, 1920, 1080), size, 12),    # above
  panel.place((20, 900), (60, 0, 1920, 1080), size, 12),     # left
  panel.place((1900, 900), (0, 0, 1860, 1080), size, 12),    # right
  panel.place((-500, 1050), (-1920, 0, 0, 1020), size, 12),  # a second screen on the left
]))`);
  assert.deepEqual(spots, [[1340, 648], [1588, 648], [1340, 60], [72, 708], [1528, 708], [-660, 648]]);
});

test('the panel shows how the show is set, and hides what cannot work', { skip }, async () => {
  const [on, off, gone] = await py(`
hello = {'systems': [{'id': 'club', 'name': 'Club'}]}
said = {'song': {'title': 'Late', 'artist': 'Someone'}, 'wled': {'output': True}, 'system': {'choice': 'club'}, 'volume': {'level': 50, 'ready': True}, 'delay': {'on': False, 'seconds': 2, 'ready': True}}
print(json.dumps([panel.view(hello, said), panel.view(hello, {'volume': {'level': 50, 'ready': False}, 'delay': {'on': False, 'ready': False}}), panel.view({}, None)]))`);
  assert.deepEqual(on, { live: true, title: 'Late', artist: 'Someone', styles: [['auto', 'Auto'], ['club', 'Club']], style: 'club', lights: true, volume: 50, delayed: false, can_delay: true, seconds: 2 });
  assert.deepEqual([off.title, off.volume, off.can_delay], ['Nothing playing', null, false]);
  assert.deepEqual([gone.title, gone.live], ['The show is not answering', false]);
});

test('a choice stays on screen until the show has had time to say the same', { skip }, async () => {
  const seen = await py(`
now = [0]
held = panel.Held(lambda: now[0])
held.put('volume', 30)
first = held.over({'volume': 80, 'lights': True})
gone = held.over({'live': False})
now[0] = panel.HOLD_S + 0.1
print(json.dumps([first, gone, held.over({'volume': 80})]))`);
  assert.deepEqual(seen, [{ volume: 30, lights: true }, { live: false }, { volume: 80 }]);
});

test('rounded shapes are smooth: clear corners, soft edges, full inside', { skip }, async () => {
  const [hex] = await py(`
png = shapes.rounded_png(12, 12, 6, '#ffffff')
at = png.index(b'IDAT')
print(json.dumps([png[at + 4:].hex()]))`);
  const raw = inflateSync(Buffer.from(hex, 'hex'));
  const alpha = (x, y) => raw[y * (1 + 12 * 4) + 1 + x * 4 + 3];
  assert.equal(alpha(0, 0), 0);
  assert.equal(alpha(11, 11), 0);
  assert.equal(alpha(6, 6), 255);
  assert.ok(alpha(1, 2) > 0 && alpha(1, 2) < 255, 'a half-covered pixel on the curve');
});

test('the controls change the show, and asking for Restart only tells the icon', { skip }, async () => {
  const server = await startFakeServer({ port: 0 });
  try {
    const seen = await py(`
port = ${server.port}
panel.Panel.show_window = lambda self: None   # nothing on the owner's screen
told = []
p = panel.Panel(port)
def wait(seconds, done=lambda: False):
    until = time.monotonic() + seconds
    while time.monotonic() < until and not done():
        p.root.update(); time.sleep(0.01)
wait(10, lambda: p.shown and p.shown['live'])
before = tray.visit(port)[1]
p.lights.clicked(None); p.styles['club'].press(); p.volume.set(35); p.delayed.clicked(None)
wait(0.6)
after = tray.visit(port)[1]
p.tray = 1
class Fake:
    def PostMessageW(self, *a): told.append(a[1:3])
    def AllowSetForegroundWindow(self, *a): pass
real, tray.user32 = tray.user32, Fake()
p.ask_tray('restart')
print(json.dumps({'lights': [before['wled']['output'], after['wled']['output']], 'style': after['system']['choice'], 'volume': after['volume']['level'], 'delay': [before['delay']['on'], after['delay']['on']], 'told': told == [(tray.WM_PANEL, tray.PANEL_ASKS.index('restart'))]}))`);
    assert.notEqual(seen.lights[0], seen.lights[1]);
    assert.notEqual(seen.delay[0], seen.delay[1]);
    assert.deepEqual([seen.style, seen.volume, seen.told], ['club', 35, true]);
  } finally {
    server.close();
  }
});
