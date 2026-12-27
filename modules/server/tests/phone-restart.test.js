import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { existsSync, mkdtempSync, utimesSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createApp } from '../index.js';
import { restartNote, takeRestartNote } from '../restart-note.js';
import { FakeAnalyser, FakeShow, makeLeds } from './fakes.js';

const freePort = () => new Promise((resolve) => {
  const s = createServer().listen(0, '127.0.0.1', () => {
    const { port } = s.address();
    s.close(() => resolve(port));
  });
});
const temp = () => mkdtempSync(join(tmpdir(), 'phone-restart-'));

async function show(port, dataDir, restartDir, use) {
  const app = createApp({ modules: { Analyser: FakeAnalyser, Show: FakeShow, leds: makeLeds() }, dataDir, port, restartDir, findAddress: async () => '127.0.0.2' });
  await app.start();
  try {
    await use(app);
  } finally {
    await app.stop();
  }
}

test('a restart note is read once, and an old one is ignored', () => {
  const dir = temp();
  const file = restartNote(4100, dir);
  writeFileSync(file, '');
  assert.equal(takeRestartNote(4100, dir), true);
  assert.equal(takeRestartNote(4100, dir), false);
  writeFileSync(file, '');
  const old = new Date(Date.now() - 3 * 60_000);
  utimesSync(file, old, old);
  assert.equal(takeRestartNote(4100, dir), false);
  assert.equal(existsSync(file), false);
});

test('phone control comes back after a restart, and only then', async () => {
  const [port, data, notes] = [await freePort(), temp(), temp()];
  const restart = () => writeFileSync(restartNote(port, notes), '');
  const on = [];
  const look = (app) => on.push(app.phone.on);
  await show(port, data, notes, async (app) => { look(app); await app.phone.set(true); });
  restart();
  await show(port, data, notes, async (app) => {
    look(app);
    assert.equal((await fetch(`http://127.0.0.2:${port}/`)).status, 200);
  });
  await show(port, data, notes, look); // a real stop and start
  restart();
  await show(port, data, notes, look); // a restart, but it was off
  await show(port, data, notes, async (app) => { await app.phone.set(true); await app.phone.set(false); }); // switched off, as a PIN lockout does
  restart();
  await show(port, data, notes, look);
  assert.deepEqual(on, [false, true, false, false, false]);
});

const python = join(homedir(), '.venvs', 'wled-lightshow', 'Scripts', 'python.exe');
test('Foresight leaves the note only when it restarts a running show', { skip: !existsSync(python) }, async () => {
  const code = [
    'import os, socket, sys, tempfile',
    'sys.path.insert(0, sys.argv[1]); import controller',
    'controller.stop_show = controller.start_show = lambda *a: None; controller.time.sleep = lambda s: None',
    'def restarted(port):',
    '    path = os.path.join(tempfile.gettempdir(), f"lightshow-restart-{port}")',
    '    controller.restart_show(port); left = os.path.exists(path)',
    '    if left: os.remove(path)',
    '    return left',
    's = socket.socket(); s.bind(("127.0.0.1", 0)); s.listen(); port = s.getsockname()[1]',
    'print(restarted(port)); s.close(); print(restarted(port))',
  ].join('\n');
  const out = await new Promise((resolve, reject) => execFile(python, ['-c', code, join(import.meta.dirname, '..', '..', '..', 'launcher')], { timeout: 15_000 }, (err, stdout) => (err ? reject(err) : resolve(stdout))));
  assert.deepEqual(out.trim().split(/\r?\n/), ['True', 'False']);
});
