import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { writeShowMarker } from '../show-marker.js';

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
