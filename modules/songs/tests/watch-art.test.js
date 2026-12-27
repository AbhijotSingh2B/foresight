// The watcher's cover reading (watch.ps1), on a picture from this project instead of a player's (Windows only).
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

const picture = join(import.meta.dirname, '..', '..', '..', 'docs', 'foresight-logo.png');
const script = readFileSync(join(import.meta.dirname, '..', 'watch.ps1'), 'utf8');
const functions = script.slice(script.indexOf('Add-Type'), script.indexOf('$manager = $null'));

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

test('a picture the player swaps after the song changed is sent too, and the same one only once', { skip: process.platform !== 'win32' }, () => {
  const second = join(import.meta.dirname, '..', '..', '..', 'docs', 'img', 'page-light.png');
  const run = spawnSync('powershell.exe', ['-NoProfile', '-Command', '-'], {
    encoding: 'utf8', timeout: 60_000, env: { ...process.env, TEST_PICTURE: picture, TEST_SECOND: second },
    input: `& {\n${functions}
      $fileType = [Windows.Storage.StorageFile,Windows.Storage,ContentType=WindowsRuntime]
      $referenceType = [Windows.Storage.Streams.RandomAccessStreamReference,Windows.Storage.Streams,ContentType=WindowsRuntime]
      $old, $new = $env:TEST_PICTURE, $env:TEST_SECOND | ForEach-Object { $referenceType::CreateFromFile((Wait-WinRT ($fileType::GetFileFromPathAsync($_)) $fileType)) }
      $song = [pscustomobject]@{ title = 'A'; artist = 'B'; duration = 100 }
      $start = Get-Date
      function Look($picture, $seconds) {
        $script:thumbnail = $picture
        Update-Art $song $start.AddSeconds($seconds)
        if ($script:artTask) { [void]$script:artTask.Wait(20000) }
        Step-Art
      }
      Look $old 0; Look $old 1; Look $new 3; Look $new 5; Look $new 8
      Send-Control $null 'cover'; Look $new 9\n}\n\n`,
  });
  const covers = run.stdout.split('\n').filter((l) => l.includes('"art"')).map((l) => Buffer.from(JSON.parse(l).art, 'base64'));
  assert.equal(covers.length, 3, `${covers.length} covers. ${run.stderr}`);
  assert.ok(covers[0].equals(readFileSync(picture)) && covers[1].equals(readFileSync(second)) && covers[2].equals(covers[1]), 'the third was asked for by the page');
});
