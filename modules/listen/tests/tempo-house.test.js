import assert from 'node:assert/strict';
import test from 'node:test';
import { slow } from './slow.js';
import { Analyser } from '../index.js';
import { Tempo } from '../tempo.js';
import { makeGroove } from './groove-synth.js';
import { RATE } from './helpers.js';

function bpmTrace(samples) {
  const a = new Analyser(RATE);
  a.noteDetection = false;
  const rows = [];
  for (let i = 0; i < samples.length; i += 480) {
    a.push(samples.subarray(i, i + 480));
    if (i % RATE === 0) rows.push({ time: a.time, bpm: a.tempo.bpm, locked: a.tempo.locked });
  }
  return rows;
}

function holdsAt(rows, bpm, lockBy) {
  const first = rows.find((r) => r.locked);
  assert.ok(first && first.time <= lockBy, `locked by ${lockBy} s (was ${first?.time})`);
  assert.ok(Math.abs(first.bpm - bpm) < 2, `locked at ${first.bpm}`);
  for (const r of rows.filter((x) => x.time >= first.time)) assert.ok(Math.abs(r.bpm - bpm) < 2, `${r.bpm} at ${r.time}`);
}

slow('a clear 124 BPM four-on-the-floor house groove locks at 124 within 8 s and holds', () => {
  const g = makeGroove({ bpm: 124, seconds: 40, accentEvery: 0, kickSteps: [0, 1, 2, 3], snareBeats: [1, 3], hatSteps: [0.5, 1.5, 2.5, 3.5], bassSteps: [0.5, 1.5, 2.5, 3.5] });
  holdsAt(bpmTrace(g.samples), 124, 8);
});

slow('68 BPM half-time with 16th hats still locks at 68', () => {
  const g = makeGroove({ bpm: 68, seconds: 40, accentEvery: 0, hats: 16, kickSteps: [0, 0.75, 2.5], snareBeats: [1, 3] });
  holdsAt(bpmTrace(g.samples), 68, 10);
});

function lockedTempo(bpm, fit) {
  const tempo = new Tempo(RATE, 512, 0.02);
  tempo.fitAt = (b) => fit(b);
  for (let i = 0; i < 4; i++) tempo.decide(bpm, 0.6, 5 + i * 0.5);
  return tempo;
}

test('4:3 and 3:4 jumps need strong evidence, locked or not', () => {
  for (const [from, to] of [[124, 165.3], [165.3, 124], [90, 120]]) {
    const equal = lockedTempo(from, () => 0.5);
    for (let i = 0; i < 20; i++) equal.decide(to, 0.6, 20 + i * 0.5);
    assert.ok(Math.abs(equal.bpm - from) < 2, `${from} to ${to} on equal fit: ${equal.bpm}`);
    const early = new Tempo(RATE, 512, 0.02);
    early.fitAt = () => 0.5;
    early.decide(from, 0.4, 5);
    assert.equal(early.locked, false);
    for (let i = 0; i < 20; i++) early.decide(to, 0.6, 6 + i * 0.5);
    assert.ok(Math.abs(early.bpm - from) < 2, `unlocked ${from} to ${to}: ${early.bpm}`);
    const clear = lockedTempo(from, (b) => (Math.abs(b / to - 1) < 0.05 ? 0.9 : 0.5));
    for (let i = 0; i < 30; i++) clear.decide(to, 0.6, 20 + i * 0.5);
    assert.ok(Math.abs(clear.bpm - to) < 3, `${from} to ${to} on clear evidence: ${clear.bpm}`);
  }
});

test('a held half-time tempo is corrected when the bass hits every beat of the faster one', () => {
  const tempo = lockedTempo(62, () => 0.6);
  tempo.candidatePulse = 0.8;
  for (let i = 0; i < 10; i++) tempo.decide(124, 0.6, 20 + i * 0.5);
  assert.ok(Math.abs(tempo.bpm - 124) < 3, `${tempo.bpm}`);
});
