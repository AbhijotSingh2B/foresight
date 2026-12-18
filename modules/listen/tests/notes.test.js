import test from 'node:test';
import assert from 'node:assert/strict';
import { melody, notesOf, score, drumsOnly } from './notes-synth.js';
import { makeTrack } from '../index.js';

// Pitch 0..1 maps MIDI 40..96. Onset recall and precision use a 30 ms window; pitch is within one semitone.
const solo = (instrument, extra = {}) => melody({ instrument, notes: 60, seed: 11, high: instrument === 'piano' ? 96 : 88, ...extra });

function check(name, { instrument, drums = 0, recall, precision, pitch }) {
  const m = solo(instrument, { drums });
  const result = score(notesOf(m.samples, m.rate), m.truth);
  assert.ok(result.recall >= recall, `${name} recall ${result.recall.toFixed(3)}`);
  assert.ok(result.precision >= precision, `${name} precision ${result.precision.toFixed(3)}`);
  assert.ok(result.within1 >= pitch, `${name} within 1 semitone ${result.within1.toFixed(3)}`);
  assert.ok(result.octave <= 0.05, `${name} octave errors ${result.octave.toFixed(3)}`);
  assert.ok(Math.abs(result.offset) < 0.02, `${name} mean onset offset ${result.offset.toFixed(3)}`);
}

test('plucked guitar: solo notes found on time and in tune', () => {
  check('guitar', { instrument: 'guitar', recall: 0.9, precision: 0.95, pitch: 0.92 });
});

test('struck piano: solo notes found on time and in tune', () => {
  check('piano', { instrument: 'piano', recall: 0.9, precision: 0.95, pitch: 0.95 });
});

test('guitar and piano over kick, snare and hats still reach the targets', () => {
  check('guitar+drums', { instrument: 'guitar', drums: 0.5, recall: 0.85, precision: 0.9, pitch: 0.9 });
  check('piano+drums', { instrument: 'piano', drums: 0.5, recall: 0.85, precision: 0.9, pitch: 0.9 });
});

test('drums alone give fewer than 3 false notes a minute', () => {
  const d = drumsOnly({ seconds: 60 });
  const fired = notesOf(d.samples, d.rate).length;
  assert.ok(fired / (d.duration / 60) < 3, `${fired} notes in ${d.duration.toFixed(1)} s`);
});

test('the generated music (bass, stabs, pads, crashes) never breaks the contract', () => {
  const t = makeTrack({ bpm: 126, sections: [['groove', 4], ['chorus', 4], ['build', 2], ['drop', 4]] });
  const notes = notesOf(t.samples, t.rate);
  for (let i = 0; i < notes.length; i++) {
    assert.equal(notes[i].type, 'note');
    assert.ok(notes[i].pitch >= 0 && notes[i].pitch <= 1);
    assert.ok(notes[i].strength >= 0 && notes[i].strength <= 1);
  }
});

test('a sustained vowel with vibrato fires at most once, and a sung phrase about once per sung note', () => {
  const one = melody({ instrument: 'voice', notes: 1, low: 60, high: 60, seconds: 20 });
  assert.ok(notesOf(one.samples, one.rate).length <= 1);
  const phrase = melody({ instrument: 'voice', notes: 12, low: 48, high: 60, gap: [1.5, 2.5], seed: 5 });
  assert.ok(notesOf(phrase.samples, phrase.rate).length <= 1.5 * phrase.truth.length);
});

test('events obey the contract: sorted enough, at most 3 per onset and 12 a second', () => {
  const m = melody({ instrument: 'piano', notes: 80, high: 96, gap: [0.05, 0.12], chordShare: 0.6, seed: 9, drums: 0.3 });
  const notes = notesOf(m.samples, m.rate);
  assert.ok(notes.length > 0);
  const perOnset = new Map();
  for (const n of notes) {
    assert.ok(Number.isFinite(n.time) && n.pitch >= 0 && n.pitch <= 1 && n.strength >= 0 && n.strength <= 1);
    perOnset.set(n.time, (perOnset.get(n.time) ?? 0) + 1);
  }
  for (const count of perOnset.values()) assert.ok(count <= 3);
  for (let i = 0; i < notes.length; i++) {
    const inSecond = notes.filter((n) => n.time >= notes[i].time && n.time < notes[i].time + 1).length;
    assert.ok(inSecond <= 12, `${inSecond} notes in one second`);
  }
});

test('turning the detector off silences it, and chunk size does not change what is found', () => {
  const m = solo('guitar', { notes: 20 });
  assert.equal(notesOf(m.samples, m.rate, { setup: (a) => { a.noteDetection = false; } }).length, 0);
  const a = notesOf(m.samples, m.rate, { chunk: 480 });
  const b = notesOf(m.samples, m.rate, { chunk: 1031 });
  assert.equal(a.length, b.length);
  assert.ok(a.every((n, i) => Math.abs(n.time - b[i].time) < 1e-9 && n.pitch === b[i].pitch));
});

test('44.1 kHz audio works as well', () => {
  const m = melody({ instrument: 'guitar', notes: 30, seed: 4, rate: 44100 });
  const result = score(notesOf(m.samples, m.rate), m.truth);
  assert.ok(result.recall >= 0.85 && result.precision >= 0.9 && result.within1 >= 0.9, JSON.stringify(result));
});
