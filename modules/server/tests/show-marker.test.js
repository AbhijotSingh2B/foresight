import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { writeShowMarker } from '../show-marker.js';

test('the launcher can ask the show to save before it stops it', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'marker-'));
  let saves = 0;
  const remove = writeShowMarker({ root: 'C:/show', dir, env: {}, save: () => saves++ });
  try {
    assert.equal(JSON.parse(readFileSync(join(dir, `${process.pid}.json`), 'utf8')).saves, true);
    writeFileSync(join(dir, '1.save'), ''); // for another show
    const request = join(dir, `${process.pid}.save`);
    writeFileSync(request, 'save');
    for (let i = 0; i < 200 && existsSync(request); i++) await new Promise((r) => setTimeout(r, 10));
    assert.equal(existsSync(request), false, 'taken away once saved');
    assert.ok(saves >= 1);
    assert.equal(existsSync(join(dir, '1.save')), true);
  } finally {
    remove();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the marker names the show and its watcher, is removed, and stale ones are cleared', () => {
  const dir = mkdtempSync(join(tmpdir(), 'marker-'));
  try {
    const gone = join(dir, '999999999.json');
    writeFileSync(gone, JSON.stringify({ pid: 999999999, watcher: null }));
    const restarted = join(dir, '999999998.json'); // the same watcher's earlier child
    writeFileSync(restarted, JSON.stringify({ pid: 999999998, watcher: 4242 }));
    const remove = writeShowMarker({ root: 'C:/show', dir, ppid: 4242, env: { WATCH_REPORT_DEPENDENCIES: '1' } });
    const file = join(dir, `${process.pid}.json`);
    const { pid, watcher, root } = JSON.parse(readFileSync(file, 'utf8'));
    assert.deepEqual([pid, watcher, root], [process.pid, 4242, 'C:/show']);
    assert.deepEqual([existsSync(gone), existsSync(restarted)], [false, false]);
    remove();
    assert.equal(existsSync(file), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
