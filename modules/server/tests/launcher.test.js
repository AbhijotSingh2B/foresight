// Foresight's detection of shows that are already running, and stopping one by its process id (Windows only).
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const python = join(homedir(), '.venvs', 'wled-lightshow', 'Scripts', 'python.exe');
const skip = process.platform !== 'win32' || !existsSync(python);
const launcher = join(import.meta.dirname, '..', '..', '..', 'launcher');
const py = (code) => execFileSync(python, ['-c', `import sys, json; sys.path.insert(0, ${JSON.stringify(launcher)}); import controller; ${code}`], { encoding: 'utf8', timeout: 30_000 }).trim();
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };

test('a detected show is described in plain words', { skip }, () => {
  const text = (show) => py(`print(controller.describe_show(${JSON.stringify(show).replace(/true/g, 'True').replace(/false/g, 'False').replace(/null/g, 'None')}))`);
  assert.match(text({ ports: [4100], started: '2026-12-23T23:34:12', parent: 'node.exe --watch main.js', cmd: 'node main.js' }), /port 4100, since 23:34, started by watch mode/);
  assert.match(text({ ports: [], started: '2026-12-23T08:05:00', parent: 'cmd.exe /c "Light show.bat"', cmd: 'node main.js' }), /starting \(no port yet\), since 08:05, started by Light show\.bat/);
});

test('find-shows sees a node running main.js, and stop-by-pid stops it but never another node', { skip }, async () => {
  const show = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)', 'main.js'], { stdio: 'ignore', windowsHide: true });
  const other = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)', 'not-a-show.js'], { stdio: 'ignore', windowsHide: true });
  try {
    await new Promise((r) => setTimeout(r, 800));
    const found = JSON.parse(py('print(json.dumps(controller.find_shows()))'));
    assert.ok(found.some((s) => s.pid === show.pid), 'the fake show is listed');
    assert.ok(!found.some((s) => s.pid === other.pid), 'another node program is not');
    py(`controller.stop_by_pid(${other.pid})`);
    assert.equal(alive(other.pid), true, 'a node that is not a show is left alone');
    py(`controller.stop_by_pid(${show.pid})`);
    await new Promise((r) => setTimeout(r, 500));
    assert.equal(alive(show.pid), false, 'the show was stopped');
  } finally {
    show.kill();
    other.kill();
  }
});

test('Foresight looks for shows rarely, and at once when the show comes or goes', { skip }, () => {
  const out = py([
    's = controller.ScanSchedule()',
    's.CONNECTED_S = s.WAITING_S = 0.4',
    'import time',
    'def took():\n    t = time.monotonic(); s.wait(); return time.monotonic() - t > 0.3',
    's.link(True); first = took()',
    's.link(True); same = took()',
    's.link(False); gone = took()',
    's.ask(); asked = took()',
    'print(first, same, gone, asked)',
  ].join('\n'));
  assert.equal(out, 'False True False False');
  assert.ok(Number(py('print(controller.ScanSchedule.CONNECTED_S)')) >= 60);
});
