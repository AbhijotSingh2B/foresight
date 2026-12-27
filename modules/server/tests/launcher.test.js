// Foresight's detection of shows that are already running, and stopping one by its process id (Windows only).
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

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

test('find-shows sees a marked show, and stop-by-pid lets it save and stops it, but never another project', { skip }, async () => {
  const idle = (code = '') => spawn(process.execPath, ['-e', `${code}; setInterval(() => {}, 1000)`, 'main.js'], { stdio: 'ignore', windowsHide: true });
  const dir = mkdtempSync(join(tmpdir(), 'launcher-'));
  const saved = join(dir, 'saved');
  const marker = pathToFileURL(join(import.meta.dirname, '..', 'show-marker.js')).href;
  const show = idle(`import(${JSON.stringify(marker)}).then((m) => m.writeShowMarker({ root: 'test', env: {}, save: () => require('fs').writeFileSync(${JSON.stringify(saved)}, '') }))`);
  const other = idle(); // another project: same command line, no marker
  try {
    await sleep(800);
    const list = () => JSON.parse(py('print(json.dumps(controller.find_shows()))'));
    // A very busy PC can make the listing time out and come back empty.
    let found = list();
    for (let i = 0; i < 2 && !found.some((s) => s.pid === show.pid); i++) found = list();
    assert.ok(found.some((s) => s.pid === show.pid), 'the fake show is listed');
    assert.ok(!found.some((s) => s.pid === other.pid), 'another project\'s main.js is not');
    py(`controller.stop_by_pid(${other.pid})`);
    assert.equal(alive(other.pid), true, 'another project is left alone');
    py(`controller.stop_by_pid(${show.pid})`);
    await sleep(500);
    assert.equal(alive(show.pid), false, 'the show was stopped');
    assert.ok(existsSync(saved), 'and saved first');
  } finally {
    show.kill();
    other.kill();
    rmSync(join(tmpdir(), 'lightshow-shows', `${show.pid}.json`), { force: true });
    rmSync(dir, { recursive: true, force: true });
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

test('Foresight starts the show once when none was there, never after one was stopped', { skip }, () => {
  const starts = (change, autostart = 'True', blocked = 'False') => py(`print(controller.should_autostart(${autostart}, dict({'started': False, 'seen': False, 'scanned': True, 'since': 0}, **${change}), ${blocked}, 10))`);
  assert.equal(starts('{}'), 'True');
  assert.equal(starts("{'seen': True}"), 'False', 'it was running and was stopped from the tray, the page or here');
  assert.equal(starts("{'started': True}"), 'False');
  assert.equal(starts("{'scanned': False}"), 'False');
  assert.equal(starts('{}', 'False'), 'False');
  assert.equal(starts('{}', 'True', 'True'), 'False');
});
