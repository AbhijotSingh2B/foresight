import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { presetText, speakerStatus, speakersSummary, withDelay, withTicked } from '../setup/music/speakers.js';

test('ticking adds, unticking removes, never more than four', () => {
  let list = [];
  for (const n of ['A', 'B', 'C', 'D', 'E']) list = withTicked(list, n, true);
  assert.deepEqual(list.map((s) => s.name), ['A', 'B', 'C', 'D']);
  list = withTicked(list, 'B', false);
  assert.deepEqual(list.map((s) => s.name), ['A', 'C', 'D']);
  assert.equal(withTicked(list, 'A', true).find((s) => s.name === 'A').delayMs, 0);
});

test('alignment is a whole number of ms from 0 to 500', () => {
  const list = [{ name: 'A', delayMs: 0 }, { name: 'B', delayMs: 0 }];
  assert.equal(withDelay(list, 'B', 900)[1].delayMs, 500);
  assert.equal(withDelay(list, 'B', -4)[1].delayMs, 0);
  assert.equal(withDelay(list, 'B', '120.4')[1].delayMs, 120);
  assert.equal(withDelay(list, 'B', 120)[0].delayMs, 0);
});

test('plain words for each state', () => {
  assert.equal(speakerStatus({ state: 'playing', detail: '' }), 'Playing');
  assert.match(speakerStatus({ state: 'missing', detail: 'Not connected or switched off' }), /^Not found/);
  assert.equal(speakerStatus({ state: 'error', detail: "it can't run at 48000 Hz" }), "Problem: it can't run at 48000 Hz");
  assert.match(speakersSummary({ list: [], cable: true, usingDefault: true }), /Windows default/);
  assert.match(speakersSummary({ list: [{ name: 'A' }], cable: false, usingDefault: true }), /VB-CABLE/);
  assert.match(speakersSummary({ list: [{ name: 'A' }], cable: true, usingDefault: true }), /None of the ticked/);
  assert.equal(speakersSummary({ list: [{ name: 'A' }], cable: true, usingDefault: false }), '');
});

test('the page has the card in Music sources, after the AirPlay card, and no px sizes in the new code', () => {
  const html = readFileSync(new URL('../setup/music/view.js', import.meta.url), 'utf8');
  assert.ok(html.indexOf('id="airplay-box"') < html.indexOf('id="speakers-box"'));
  assert.ok(html.indexOf('id="speakers-box"') < html.indexOf('id="sec-demo"'));
  assert.doesNotMatch(readFileSync(new URL('../setup/music/speakers.js', import.meta.url), 'utf8'), /\d\s?px\b/);
});

test('presetText: says what is saved for a speaker', () => {
  assert.equal(presetText(null), 'No timing saved');
  assert.equal(presetText({ seconds: 2.5, delayedMs: 40 }), 'Saved: 2.5 s, +40 ms');
  assert.equal(presetText({ seconds: 1, delayedMs: -20 }), 'Saved: 1 s, -20 ms');
});
