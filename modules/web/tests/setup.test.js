import assert from 'node:assert/strict';
import { test } from 'node:test';
import { messagesFor, nudgeText, progressText, usable } from '../setup/guide/actions.js';

test('buttons send exactly their messages', () => {
  assert.deepEqual(messagesFor('scan'), [{ type: 'setupScan' }]);
  assert.deepEqual(messagesFor('delay-on', { seconds: 2 }), [{ type: 'delay', on: true, seconds: 2 }]);
  assert.deepEqual(messagesFor('delay-on'), [{ type: 'delay', on: true, seconds: 1.5 }]);
  assert.deepEqual(messagesFor('genre-off'), [{ type: 'genreLookup', on: false }, { type: 'setupAnswer', id: 'genre' }]);
  assert.deepEqual(messagesFor('power:2000'), [{ type: 'powerLimit', milliamps: 2000 }]);
  assert.deepEqual(messagesFor('speaker:bluetooth'), [{ type: 'setupSpeaker', kind: 'bluetooth' }]);
  assert.deepEqual(messagesFor('answer:phone'), [{ type: 'setupAnswer', id: 'phone' }]);
  assert.deepEqual(messagesFor('answer:evil'), []);
  assert.deepEqual(messagesFor('nonsense'), []);
});

test('density: the strip length comes from the LED count WLED reported, kept between 1 and 5 m', () => {
  assert.deepEqual(messagesFor('perMetre:60', { count: 120 })[0], { type: 'previewStrip', perMetre: 60, metres: 2 });
  assert.deepEqual(messagesFor('perMetre:30', { count: 30 })[0], { type: 'previewStrip', perMetre: 30, metres: 1 });
  assert.equal(messagesFor('perMetre:30', { count: 900 })[0].metres, 5);
  assert.equal(messagesFor('perMetre:144', { count: 10 })[0].metres, 1);
  assert.deepEqual(messagesFor('perMetre:30', { count: 30 })[1], { type: 'setupAnswer', id: 'strip' });
});

test('a phone only gets buttons it can press', () => {
  const pc = { needsPc: true, actions: [{ id: 'scan' }] };
  const plain = { actions: [{ id: 'output-on' }, { id: 'power:1000' }] };
  const speakers = { actions: [{ id: 'speaker:wired' }] };
  assert.equal(usable(pc, false), true);
  assert.equal(usable(pc, true), false);
  assert.equal(usable(plain, true), true);
  assert.equal(usable(speakers, true), false);
});

test('progress and nudge lines', () => {
  assert.equal(progressText({ remaining: 0, problems: 0 }), 'Everything is set up.');
  assert.equal(progressText({ remaining: 3, problems: 1 }), '1 thing to fix, 2 to choose.');
  assert.equal(progressText({ remaining: 2, problems: 0 }), '2 things left to choose. Nothing is broken.');
  assert.equal(nudgeText({ done: true, remaining: 4, problems: 0 }), '');
  assert.equal(nudgeText({ done: true, remaining: 4, problems: 2 }), 'Setup found 2 things to fix.');
  assert.equal(nudgeText({ done: false, remaining: 1, problems: 0 }), 'Setup is not finished.');
  assert.equal(nudgeText(null), '');
});

test('new buttons: delay off, stop streaming, make shortcuts; notes prove a press did something', async () => {
  const { noteFor } = await import('../setup/guide/actions.js');
  assert.deepEqual(messagesFor('delay-off', { seconds: 2 }), [{ type: 'delay', on: false, seconds: 2 }]);
  assert.deepEqual(messagesFor('output-off'), [{ type: 'output', on: false }]);
  assert.deepEqual(messagesFor('make-shortcuts'), [{ type: 'setupShortcuts' }]);
  assert.match(noteFor({ id: 'mic', actions: [{ id: 'recheck' }] }, { checkedAt: Date.now() }), /^Last checked /);
  assert.equal(noteFor({ id: 'mic', actions: [{ id: 'recheck' }] }, { checkedAt: 0 }), '');
  assert.equal(noteFor({ id: 'launcher', actions: [] }, { shortcuts: { message: 'Made it.' } }), 'Made it.');
});

test('phone PIN buttons', () => {
  assert.deepEqual(messagesFor('phone-pin-on'), [{ type: 'phonePin', on: true }]);
  assert.deepEqual(messagesFor('phone-pin-off'), [{ type: 'phonePin', on: false }]);
});
