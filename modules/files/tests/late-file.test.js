import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { LateFile } from '../late-file.js';

let dir;
let file;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'late-file-'));
  file = path.join(dir, 'nested', 'x.txt');
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));
const read = () => fs.readFileSync(file, 'utf8');
async function until(done) {
  // Windows refuses to replace a file while anything reads it, and the save is then tried again after 2 s.
  for (const end = Date.now() + 10_000; Date.now() < end && !done();) await new Promise((r) => setTimeout(r, 20));
  assert.ok(done());
}

test('many changes make one save, the newest text, and leave no second file', async () => {
  let asked = 0;
  let text = '';
  const late = new LateFile(file, () => { asked++; return text; });
  for (text of ['a', 'b', 'c']) late.changed(20);
  await until(() => fs.existsSync(file));
  assert.deepEqual([asked, read()], [1, 'c']);
  assert.deepEqual(fs.readdirSync(path.dirname(file)), ['x.txt']);
});

test('a change that should be saved soon does not wait for the slow save', async () => {
  const late = new LateFile(file, () => 'chosen');
  late.changed(60_000);
  late.changed(10);
  await until(() => fs.existsSync(file));
  late.changed(10);
  late.changed(60_000);
  fs.rmSync(file);
  await until(() => fs.existsSync(file));
});

test('saving does not use the calls that hold up the show', async (t) => {
  for (const name of ['writeFileSync', 'renameSync', 'mkdirSync']) t.mock.method(fs, name, () => assert.fail(name));
  const late = new LateFile(file, () => 'x');
  late.changed(1);
  await until(() => fs.existsSync(file));
});

test('stopping during a save keeps the newest text', async () => {
  let text = 'old'.repeat(100_000);
  const late = new LateFile(file, () => text);
  for (const steps of [0, 1, 2, 3, 5, 8]) {
    text = 'old'.repeat(100_000);
    late.changed(1);
    await new Promise((r) => setTimeout(r, 2));
    for (let i = 0; i < steps; i++) await new Promise(setImmediate);
    text = `new ${steps}`;
    late.changed();
    late.flush();
    await new Promise((r) => setTimeout(r, 60));
    assert.equal(read(), `new ${steps}`);
  }
});

test('a save that fails leaves the old file whole and is tried again', async (t) => {
  fs.mkdirSync(path.dirname(file));
  fs.writeFileSync(file, 'before');
  const late = new LateFile(file, () => 'after');
  const rename = t.mock.method(fs.promises, 'rename', async () => { throw new Error('busy'); });
  late.changed(1);
  await until(() => rename.mock.callCount() === 1);
  assert.equal(read(), 'before');
  rename.mock.restore();
  await until(() => read() === 'after');
});

test('the last save, when the show stops, does not give up at the first refusal', (t) => {
  const late = new LateFile(file, () => 'last');
  const real = fs.renameSync;
  let refusals = 2;
  t.mock.method(fs, 'renameSync', (...args) => {
    if (refusals-- > 0) throw Object.assign(new Error('in use'), { code: 'EPERM' });
    return real(...args);
  });
  late.changed();
  late.flush();
  assert.equal(read(), 'last');
  t.mock.method(fs, 'renameSync', () => { throw Object.assign(new Error('in use'), { code: 'EPERM' }); });
  late.changed();
  assert.throws(() => late.flush(), /in use/, 'but it does not wait for ever');

});
