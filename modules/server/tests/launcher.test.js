// Foresight's detection of shows that are already running, and stopping one by its process id (Windows only).
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { writeShowMarker } from '../show-marker.js';
import { setTimeout as sleep } from 'node:timers/promises';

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

test('find-shows sees a marked show, and stop-by-pid stops it but never another project', { skip }, async () => {
  const idle = (script) => spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)', script], { stdio: 'ignore', windowsHide: true });
  const show = idle('main.js');
  const other = idle('main.js'); // another project: same command line, no marker
  const removeMarker = writeShowMarker({ root: launcher, pid: show.pid, env: {} });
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
  } finally {
    show.kill();
    other.kill();
    removeMarker();
  }
});
