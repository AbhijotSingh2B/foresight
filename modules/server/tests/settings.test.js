import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { loadStore } from '../settings.js';

function inTempDir(run) {
  const dir = mkdtempSync(join(tmpdir(), 'settings-'));
  const logged = [];
  const open = (file) => loadStore(file, { log: (line) => logged.push(line) });
  const save = (store) => {
    store.save();
    store.flush();
  };
  try {
    run({ file: join(dir, 'settings.json'), logged, open, save });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('a missing settings file is a quiet first run', () => {
  inTempDir(({ file, logged, open }) => {
    assert.equal(open(file).fresh, true);
    assert.deepEqual(logged, []);
    assert.equal(existsSync(`${file}.bad`), false);
  });
});

test('a corrupt settings file is logged and kept as .bad before defaults replace it', () => {
  for (const broken of ['{"port": 5000,', 'null', '[1]']) {
    inTempDir(({ file, logged, open, save }) => {
      writeFileSync(file, broken);
      save(open(file));
      assert.equal(readFileSync(`${file}.bad`, 'utf8'), broken);
      assert.equal(JSON.parse(readFileSync(file, 'utf8')).port, 4100);
      assert.match(logged.join('\n'), /settings/i);
    });
  }
});

test('a settings file that cannot be read is never written over', () => {
  inTempDir(({ file, logged, open, save }) => {
    mkdirSync(file); // reading a folder fails with something other than "missing"
    const store = open(file);
    save(store);
    assert.equal(statSync(file).isDirectory(), true);
    assert.equal(existsSync(`${file}.tmp`), false);
    assert.match(logged.join('\n'), /could not (be )?read/i);
  });
});
