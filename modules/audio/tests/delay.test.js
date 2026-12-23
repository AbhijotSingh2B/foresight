import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AudioCapture as RealCapture } from '../index.js';
import { setTimeout as sleep } from 'node:timers/promises';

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

function capture(env = {}) {
  return new AudioCapture({ candidates: node, helperPath: FAKE, env: { FAKE_MODE: 'delay', ...env }, backoff: FAST });
}
const collect = (c) => {
  const events = [];
  c.on('delay', (e) => events.push(e));
  return events;
};
const until = async (test, ms = 20000) => {
  const end = Date.now() + ms;
  while (!test()) {
    if (Date.now() > end) throw new Error('timed out');
    await sleep(10);
  }
};

test('setDelay clamps seconds to 0.5..3 and emits the new state', () => {
  const c = capture();
  const events = collect(c);
  c.setDelay({ on: true, seconds: 10 });
  c.setDelay({ on: true, seconds: 0.1 });
  c.setDelay({ on: false, seconds: 1.25 });
  assert.deepEqual(events.map((e) => [e.on, e.seconds]), [[true, 3], [true, 0.5], [false, 1.25]]);
  for (const e of events) assert.deepEqual(Object.keys(e).sort(), ['input', 'on', 'output', 'problem', 'ready', 'seconds']);
});

test('setDelay with nothing new does not emit again; bad input is ignored', () => {
  const c = capture();
  const events = collect(c);
  c.setDelay({ on: true, seconds: 2 });
  c.setDelay({ on: true, seconds: 2 });
  c.setDelay({ on: true, seconds: Number.NaN });
  c.setDelay({ on: true });
  c.setDelay(null);
  assert.equal(events.length, 1);
  assert.equal(events[0].seconds, 2);
});

test('before the helper runs, ready is false and there is no problem text', () => {
  const c = capture();
  const events = collect(c);
  c.setDelay({ on: true, seconds: 1 });
  assert.equal(events[0].ready, false);
  assert.equal(events[0].problem, '');
});

test('the helper receives the setting at start and each change, and its report is passed on', async () => {
  const c = capture();
  const events = collect(c);
  c.setDelay({ on: true, seconds: 2 });
  c.start();
  await until(() => events.some((e) => e.ready));
  const ready = events.find((e) => e.ready);
  assert.deepEqual(ready, { on: true, seconds: 2, ready: true, input: 'CABLE Output', output: 'Speakers', problem: '' });
  c.setDelay({ on: false, seconds: 2 });
  await until(() => events.some((e) => e.on === false && e.ready));
  c.stop();
});

test('when the helper dies the state says so, then recovers after the restart', async () => {
  const c = capture({ FAKE_CRASH_AFTER_MS: '150' });
  const events = collect(c);
  c.setDelay({ on: true, seconds: 1 });
  c.start();
  await until(() => events.some((e) => !e.ready && /helper/i.test(e.problem)));
  await until(() => events.filter((e) => e.ready).length >= 2);
  c.stop();
  const down = events.find((e) => !e.ready && /helper/i.test(e.problem));
  assert.equal(down.on, true);
  assert.equal(down.seconds, 1);
});

test('stop reports not ready', async () => {
  const c = capture();
  const events = collect(c);
  c.start();
  await until(() => events.some((e) => e.ready));
  c.stop();
  assert.equal(events.at(-1).ready, false);
});

test('a missing Python package is reported as a problem in the delay state', async () => {
  const c = new AudioCapture({ candidates: node, helperPath: FAKE, env: { FAKE_MODE: 'missing-package' }, backoff: FAST });
  const events = collect(c);
  c.start();
  await until(() => events.some((e) => e.problem));
  assert.equal(events.at(-1).ready, false);
});

test('the helper\'s glitch report is passed on as a glitches event', async () => {
  const c = capture();
  const seen = [];
  c.on('glitches', (g) => seen.push(g));
  c.start();
  await until(() => seen.length > 0);
  assert.equal(seen[0].underruns, 2);
  assert.equal(seen[0].dropped, 5);
  c.stop();
});

test('cleanSpeakers: up to 4, unique, never a cable, delay 0 to 500', async () => {
  const { cleanSpeakers } = await import('../index.js');
  const got = cleanSpeakers([{ name: 'A', delayMs: 800 }, { name: 'a' }, { name: 'CABLE Input' }, { name: 'B', delayMs: 12.4 }, 3]);
  assert.deepEqual(got, [{ name: 'A', delayMs: 500 }, { name: 'B', delayMs: 12 }]);
});
