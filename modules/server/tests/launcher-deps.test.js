// Foresight's dependency checks and installs (launcher/deps.py) and its ESP32 troubleshooting, on a pretend PC and ESP32:
// nothing is downloaded or changed (Windows only).
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const python = join(homedir(), '.venvs', 'wled-lightshow', 'Scripts', 'python.exe');
const skip = process.platform !== 'win32' || !existsSync(python);
const root = join(import.meta.dirname, '..', '..', '..');

for (const [name, file] of [['dependency checks, installs and start errors', 'deps_checks.py'], ['ESP32 troubleshooting and service buttons', 'esp32_checks.py']]) {
  test(name, { skip }, () => {
    const run = spawnSync(python, [join(import.meta.dirname, 'fixtures', file)], { encoding: 'utf8', timeout: 60_000 });
    assert.equal(run.status, 0, run.stderr);
  });
}

test('Foresight.bat without Python says what to do instead of failing silently', { skip: process.platform !== 'win32' }, () => {
  const nowhere = join(root, 'no-such-folder');
  const env = { SystemRoot: process.env.SystemRoot, ComSpec: process.env.ComSpec, PATH: join(process.env.SystemRoot, 'System32'), USERPROFILE: nowhere, LOCALAPPDATA: nowhere, ProgramFiles: nowhere };
  const run = spawnSync(process.env.ComSpec, ['/d', '/c', 'Foresight.bat'], { cwd: root, env, input: '\r\n', encoding: 'utf8', timeout: 20_000 });
  assert.equal(run.status, 1, run.stderr);
  assert.match(run.stdout, /needs Python 3\.12/);
  assert.match(run.stdout, /python\.org/);
});

test('the package Foresight installs is pinned to one version', () => {
  assert.match(readFileSync(join(root, 'launcher', 'requirements.txt'), 'utf8'), /^PyAudioWPatch==\d[\d.]*\r?$/m);
});
