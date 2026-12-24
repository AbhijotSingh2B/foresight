// The watcher's cover reading (watch.ps1), on a picture from this project instead of a player's (Windows only).
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

const picture = join(import.meta.dirname, '..', '..', '..', 'docs', 'foresight-logo.png');
const script = readFileSync(join(import.meta.dirname, '..', 'watch.ps1'), 'utf8');
const functions = script.slice(script.indexOf('Add-Type'), script.indexOf('# One command per stdin line'));

test('a cover Windows hands over arrives whole', { skip: process.platform !== 'win32' }, () => {
  const run = spawnSync('powershell.exe', ['-NoProfile', '-Command', '-'], {
    encoding: 'utf8', timeout: 60_000, env: { ...process.env, TEST_PICTURE: picture },
    input: `& {\n${functions}
      $fileType = [Windows.Storage.StorageFile,Windows.Storage,ContentType=WindowsRuntime]
      $file = Wait-WinRT ($fileType::GetFileFromPathAsync($env:TEST_PICTURE)) $fileType
      $script:thumbnail = [Windows.Storage.Streams.RandomAccessStreamReference,Windows.Storage.Streams,ContentType=WindowsRuntime]::CreateFromFile($file)
      Start-Art ([pscustomobject]@{ title = 'A'; artist = 'B' })
      [void]$script:artTask.Wait(20000)
      Step-Art\n}\n\n`,
  });
  const line = run.stdout.split('\n').find((l) => l.includes('"art"'));
  assert.ok(line, `no cover came back. ${run.stdout}${run.stderr}`);
  const cover = JSON.parse(line);
  assert.deepEqual([cover.title, cover.artist], ['A', 'B']);
  assert.ok(Buffer.from(cover.art, 'base64').equals(readFileSync(picture)));
});
