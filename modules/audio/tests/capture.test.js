import test, { describe, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AudioCapture as RealCapture, pythonCandidates } from '../index.js';

const FAKE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'fake-helper.js');
// Every capture made here is stopped when the file ends, so a test that fails before its own stop() cannot
// leave a helper respawning forever and keep this process (and the test run) alive.
const made = [];
class AudioCapture extends RealCapture {
  constructor(options) {
    super(options);
    made.push(this);
  }
}
after(() => made.forEach((c) => c.stop()));
const node = [{ command: process.execPath, args: [] }];
const FAST = { baseMs: 40, maxMs: 160, stableMs: 60000 };

function capture(mode, extra = {}) {
  return new AudioCapture({ candidates: node, helperPath: FAKE, env: { FAKE_MODE: mode }, backoff: FAST, ...extra });
}

function waitFor(emitter, event, count = 1, timeoutMs = 30000) {
  return new Promise((resolve, reject) => {
    const seen = [];
    const timer = setTimeout(() => reject(new Error(`timed out waiting for ${event}`)), timeoutMs);
    emitter.on(event, (value) => {
      seen.push({ value, at: Date.now() });
      if (seen.length >= count) {
        clearTimeout(timer);
        resolve(seen);
      }
    });
  });
}

// Each test starts its own helper process, and process start-up is what these tests cost, so they run side by side.
describe('audio capture', { concurrency: true }, () => {
  test('emits format and samples from the helper, and stop kills it for good, even called twice', async () => {
    const c = capture('steady');
    const format = waitFor(c, 'format');
    const samples = waitFor(c, 'samples');
    c.start();
    const [{ value: f }] = await format;
    const [{ value: s }] = await samples;
    c.stop();
    assert.deepEqual(f, { rate: 48000, device: 'Fake' });
    assert.ok(s instanceof Float32Array);
    assert.deepEqual([...s], [0.5, 0.5]);
    // stop kills a healthy helper and can be called twice: nothing arrives afterwards
    c.stop();
    let late = 0;
    c.on('samples', () => late++);
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.equal(late, 0);
  });

  test('reassembles messages the operating system splits into tiny pieces', async () => {
    const c = capture('split');
    const samples = waitFor(c, 'samples');
    c.start();
    const [{ value }] = await samples;
    c.stop();
    assert.deepEqual([...value], [0.25, -0.5, 1]);
  });

  test('restarts after a crash with growing backoff that stops at the maximum', async () => {
    const c = capture('crash');
    const delays = [];
    c.on('status', (s) => s.state === 'restarting' && delays.push(s.delayMs));
    const formats = waitFor(c, 'format', 6);
    c.start();
    await formats;
    c.stop();
    assert.deepEqual(delays.slice(0, 3), [40, 80, 160]);
    assert.ok(delays.every((d) => d <= 160));
    assert.equal(delays[delays.length - 1], 160);
  });

  test('backoff resets once the helper has run stably', async () => {
    const c = capture('crash', { backoff: { baseMs: 40, maxMs: 160, stableMs: 10 } });
    const delays = [];
    c.on('status', (s) => s.state === 'restarting' && delays.push(s.delayMs));
    const formats = waitFor(c, 'format', 3);
    c.start();
    await formats;
    c.stop();
    assert.ok(delays.length >= 2 && delays.every((d) => d === 40), JSON.stringify(delays));
  });

  test('stop ends the helper for good', async () => {
    const c = capture('crash');
    let formats = 0;
    c.on('format', () => { formats += 1; });
    const first = waitFor(c, 'format');
    c.start();
    await first;
    c.stop();
    const seen = formats;
    await new Promise((resolve) => setTimeout(resolve, 300));
    assert.equal(formats, seen);
  });

  test('reports a helpful error and does not retry when Python is missing', async () => {
    const c = new AudioCapture({ candidates: [{ command: 'wled-lightshow-no-such-python', args: [] }], backoff: FAST });
    const statuses = [];
    c.on('status', (s) => statuses.push(s.state));
    const error = waitFor(c, 'error');
    c.start();
    const [{ value }] = await error;
    assert.match(value.message, /Python 3\.12/);
    assert.match(value.message, /PyAudioWPatch/);
    assert.match(value.message, /LIGHTSHOW_PYTHON/);
    await new Promise((resolve) => setTimeout(resolve, 300));
    assert.ok(!statuses.includes('restarting'));
    assert.ok(statuses.includes('failed'));
  });

  test('falls through to the next Python when the first cannot run', async () => {
    const c = new AudioCapture({
      candidates: [{ command: 'wled-lightshow-no-such-python', args: [] }, ...node],
      helperPath: FAKE,
      env: { FAKE_MODE: 'steady' },
    });
    const format = waitFor(c, 'format');
    c.start();
    await format;
    c.stop();
  });

  test('a helper that exits with no output on the last Python is a start failure', async () => {
    const c = capture('silent-exit');
    const error = waitFor(c, 'error');
    c.start();
    const [{ value }] = await error;
    assert.match(value.message, /could not start/);
  });

  test('a missing package is reported once and not retried', async () => {
    const c = capture('missing-package');
    const errors = [];
    c.on('error', (e) => errors.push(e.message));
    const failed = waitFor(c, 'status', 1);
    c.start();
    await failed;
    await new Promise((resolve) => setTimeout(resolve, 400));
    c.stop();
    assert.deepEqual(errors, ['PyAudioWPatch is not installed.']);
  });

  test('an error with no listener does not throw', async () => {
    const c = new AudioCapture({ candidates: [{ command: 'wled-lightshow-no-such-python', args: [] }] });
    const failed = waitFor(c, 'status');
    c.start();
    await failed;
  });

});

test('Python is looked up from LIGHTSHOW_PYTHON, then the venv, then py', () => {
  const home = 'C:\\Users\\someone';
  const venv = path.join(home, '.venvs', 'wled-lightshow', 'Scripts', 'python.exe');
  const all = pythonCandidates({ env: { LIGHTSHOW_PYTHON: 'D:\\py\\python.exe' }, home, exists: () => true });
  assert.deepEqual(all.map((c) => c.command), ['D:\\py\\python.exe', venv, 'py']);
  assert.deepEqual(all[2].args, ['-3.12']);
  const noVenv = pythonCandidates({ env: {}, home, exists: () => false });
  assert.deepEqual(noVenv.map((c) => c.command), ['py']);
});

test('stop and giving up both report that the cable is gone', async () => {
  const gone = { devices: [], cableId: '', cable: false, usingDefault: true, speakers: [] };
  const stopped = capture('steady');
  const seen = [];
  stopped.on('outputs', (o) => seen.push(o));
  stopped.start();
  stopped.stop();
  assert.deepEqual(seen, [gone]);
  const failing = new AudioCapture({ candidates: [{ command: 'no-such-program-here', args: [] }], helperPath: FAKE });
  const outputs = waitFor(failing, 'outputs');
  failing.start();
  assert.deepEqual((await outputs)[0].value, gone);
});
