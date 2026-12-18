import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { EventLog } from '../event-log.js';

const at = new Date(2026, 11, 16, 19, 5, 9);
const state = (changes = {}) => ({
  bpm: 120, confidence: 0.5, locked: false, moment: 'groove', effect: 'pulse', strobing: false, song: null, refining: false,
  wled: { connected: true, output: true, count: 30, typeId: 'ws2812b' }, audio: { ok: true, device: 'Speakers', message: '' }, sim: { limited: 0 }, ...changes,
});

test('only changes become lines, with the clock and the place in the song', () => {
  const log = new EventLog({ now: () => at, position: () => 83 });
  log.state(state());
  const before = log.lines.length;
  log.state(state({ bpm: 121 }));
  assert.equal(log.lines.length, before);
  log.state(state({ moment: 'drop', strobing: true, bpm: 240 }));
  assert.deepEqual(log.lines.slice(before), [
    '19:05:09  1:23  Mood drop',
    '19:05:09  1:23  STROBE on',
    '19:05:09  1:23  BPM changed 120.0 to 240.0, confidence 0.50',
  ]);
});

test('a dragged slider makes one line', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const log = new EventLog({ settings: { brightness: 0.8, theme: 'neon' } });
  const before = log.lines.length;
  for (let i = 1; i <= 5; i++) log.settings({ brightness: i / 10, theme: 'neon' });
  t.mock.timers.tick(900);
  assert.equal(log.lines.length, before + 1);
  assert.match(log.lines.at(-1), /Set brightness 0\.5$/);
});

test('the log stays bounded, keeps titles on one line, and survives a restart', () => {
  const dir = mkdtempSync(join(tmpdir(), 'log-'));
  try {
    const file = join(dir, 'a', 'events.log');
    const log = new EventLog({ file });
    for (let i = 0; i < 700; i++) log.add(`line\n${i}`);
    log.stop();
    assert.equal(log.lines.length, 600);
    const again = new EventLog({ file });
    assert.match(again.lines.at(-2), /line 699$/);
    again.stop();
  } finally {
    rmSync(dir, { recursive: true });
  }
});
