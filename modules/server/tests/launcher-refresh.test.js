// The Refresh button in the Foresight window, against the page's fake server: it checks again and never starts anything.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { startFakeServer } from '../../web/dev/fake-server.js';

const python = join(homedir(), '.venvs', 'wled-lightshow', 'Scripts', 'python.exe');
const skip = process.platform !== 'win32' || !existsSync(python);
const launcher = join(import.meta.dirname, '..', '..', '..', 'launcher');

/** Opens the real window off screen, presses Refresh once it has settled, and reports what it showed. */
const drive = (port) => new Promise((resolve, reject) => execFile(python, ['-c', `
import sys, json, time, tkinter as tk
sys.path.insert(0, ${JSON.stringify(launcher)})
import controller, refresh_view
port = ${port}
started = []
controller.start_show = lambda *a, **k: started.append(a)
controller.log = lambda text: None
looks = []
controller.find_shows = lambda: looks.append(1) or []
controller.window_title = lambda port: 'TEST Foresight'
seen = {'texts': [], 'links': 0}
real = controller.WebSocket
def counted(*a, **k):
    ws = real(*a, **k)
    seen['links'] += 1
    return ws
controller.WebSocket = counted
made = []
class Watched(refresh_view.Refresh):
    def __init__(self, *a, **k):
        super().__init__(*a, **k)
        made.append(self)
refresh_view.Refresh = Watched
Root = tk.Tk
def off_screen():
    root = Root()
    root.withdraw()
    def words(w):
        out = []
        try: out.append(str(w.cget('text')))
        except tk.TclError: pass
        for c in w.winfo_children(): out += words(c)
        return out
    def press():
        before.update(links=seen['links'], looks=len(looks))
        made[0].button.invoke()
        seen['during'] = made[0].button.cget('text')
        root.after(100, wait)
    def wait():
        seen['texts'] += [t for t in words(root) if 'not running' in t] if ${port} != 1 else []
        if made[0].working: return root.after(100, wait)
        seen.update(note=made[0].note.cget('text'), after=made[0].button.cget('text'), newLinks=seen['links'] - before['links'], newLooks=len(looks) - before['looks'], started=len(started), words=words(root))
        root.tk.call(root.protocol('WM_DELETE_WINDOW'))
    before = {}
    root.after(4000, press)
    return root
tk.Tk = off_screen
controller.run_window('127.0.0.1', port, autostart=False)
print(json.dumps(seen))
`], { encoding: 'utf8', timeout: 40_000 }, (err, out) => (err ? reject(err) : resolve(JSON.parse(out)))));

test('Refresh connects anew, looks for shows again and says when it checked, without calling the show lost', { skip }, async () => {
  const server = await startFakeServer({ port: 0 });
  try {
    const seen = await drive(server.port);
    assert.equal(seen.during, 'Checking...');
    assert.equal(seen.after, 'Refresh');
    assert.match(seen.note, /^Checked \d\d:\d\d:\d\d$/);
    assert.equal(seen.newLinks, 1);
    assert.ok(seen.newLooks >= 1);
    assert.deepEqual(seen.texts, []);
    assert.ok(seen.words.some((text) => text.startsWith('The show is running.')));
    assert.equal(seen.started, 0);
  } finally {
    server.close();
  }
});

test('Refresh with no show running finishes and starts nothing', { skip }, async () => {
  const seen = await drive(1);
  assert.equal(seen.after, 'Refresh');
  assert.match(seen.note, /^Checked/);
  assert.equal(seen.started, 0);
});
