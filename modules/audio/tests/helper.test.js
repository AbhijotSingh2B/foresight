import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { existsSync } from 'node:fs';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const python = process.env.LIGHTSHOW_PYTHON || path.join(os.homedir(), '.venvs', 'wled-lightshow', 'Scripts', 'python.exe');
const skip = !existsSync(python) && 'the audio Python is not installed';

function runChecks(args = []) {
  const run = spawnSync(python, ['-I', path.join(here, 'fixtures', 'helper_checks.py'), ...args], {
    encoding: 'utf8',
    timeout: 120000,
  });
  assert.equal(run.status, 0, run.stdout + run.stderr);
  return JSON.parse(run.stdout.trim().split('\n').at(-1));
}

test('helper logic: devices, fallbacks, reports', { skip }, () => {
  const result = runChecks(['logic']);
  assert.deepEqual(result.failed, []);
  assert.ok(result.passed >= 15);
});

test('speakers: several outputs, own lines, missing ones skipped, devices coming and going', { skip }, () => {
  const result = runChecks(['speakers']);
  assert.deepEqual(result.failed, []);
  assert.ok(result.passed >= 25);
});

test('clean exit: the helper closes its sources and returns 0', { skip }, () => {
  const result = runChecks(['exit']);
  assert.deepEqual(result.failed, []);
});

test('delay line: exact delay, priming, resizing, underrun, no feedback of old audio', { skip }, () => {
  const result = runChecks(['line']);
  assert.deepEqual(result.failed, []);
});

test('drift: delay stays within 20 ms with clocks 400 ppm apart over 5 simulated minutes (simulated, jittery callbacks)', { skip }, () => {
  const result = runChecks(['drift', '300']);
  assert.deepEqual(result.failed, []);
  assert.ok(result.maxErrorMs < 20, `max error ${result.maxErrorMs} ms`);
});

test('delay off: uneven callbacks on a busy PC leave no gaps in the sound', { skip }, () => {
  assert.deepEqual(runChecks(['uneven']).failed, []);
});

test('the Windows volume of the cable is applied to what is played, never to what the lights hear', { skip }, () => {
  assert.deepEqual(runChecks(['volume']).failed, []);
});

test('capture hiccups: a delayed line keeps playing and catches up, no silent breaks', { skip }, () => {
  const result = runChecks(['stalls']);
  assert.deepEqual(result.failed, []);
});
