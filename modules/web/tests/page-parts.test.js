// The new page's own rules: what is open, following lyrics, dots, button order, performance.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createStage } from '../core/stage.js';
import { FrameJudge, createPerformance } from '../core/performance.js';
import { heardAt, lineAt, scriptLang, shown, whyNoLyrics, withGaps } from '../lyrics/follow.js';
import { moved, orderOf } from '../panels/buttons.js';
import { glideTime } from '../lyrics/scroll.js';
import { search, typos } from '../setup/search/match.js';
import { slices } from '../panels/colours/index.js';
import { createDismissed } from '../core/dismissed.js';
import { dotColour, ledsPerDot } from '../strip/dots.js';

test('one thing beside the player: a pop-up hides the lyrics and closing it brings them back', () => {
  const stage = createStage({ isWide: () => true });
  assert.equal(stage.now.side, 'none', 'no lyrics yet');
  assert.equal(stage.toggleLyrics(), false);
  stage.setLyricsAvailable(true);
  assert.equal(stage.now.side, 'lyrics', 'on by default on a PC');
  stage.togglePanel('style');
  assert.equal(stage.now.side, 'panel');
  stage.togglePanel('levels');
  assert.equal(stage.now.panel, 'levels');
  stage.togglePanel('levels');
  assert.equal(stage.now.side, 'lyrics');
  stage.openPanel('style');
  stage.openSetup();
  assert.deepEqual([stage.now.panel, stage.now.setup], [null, '']);
});

test('on a phone the lyrics wait to be asked for', () => {
  const stage = createStage({ isWide: () => false });
  stage.setLyricsAvailable(true);
  assert.equal(stage.now.side, 'none');
  assert.equal(stage.toggleLyrics(), true);
  assert.equal(stage.now.side, 'lyrics');
});

test('lineAt finds the line being sung, and Delayed mode moves it back', () => {
  const lines = [{ at: 5 }, { at: 9 }, { at: 9 }, { at: 20 }];
  assert.deepEqual([0, 5, 8.9, 9, 19, 99].map((s) => lineAt(lines, s)), [-1, 0, 0, 2, 2, 3]);
  assert.equal(lineAt([], 5), -1);
  assert.equal(heardAt(10, { active: 1.5 }), 8.5);
  assert.equal(heardAt(1, { active: 1.5 }), 0);
  assert.equal(heardAt(10, { active: false }), 10);
  for (const status of ['off', 'loading', 'none', 'instrumental', 'error']) assert.ok(whyNoLyrics(status), status);
});

test('button order: unknown and doubled ids go, new ones join the end', () => {
  assert.deepEqual(orderOf(['c', 'x', 'a', 'c'], ['a', 'b', 'c']), ['c', 'a', 'b']);
  assert.deepEqual(orderOf('broken', ['a']), ['a']);
  assert.deepEqual(moved(['a', 'b', 'c'], 'a', 2), ['b', 'c', 'a']);
  assert.deepEqual(moved(['a', 'b', 'c'], 'c', -4), ['c', 'a', 'b']);
});

test('dots: hue at full strength, solidity from the brightness, and long strips are grouped', () => {
  const rgb = Uint8Array.from([100, 50, 0, 0, 0, 0]);
  assert.deepEqual(dotColour(rgb, 0, 1), { r: 255, g: 128, b: 0, a: 0.57 }, 'its hue, lifted a little');
  assert.equal(dotColour(rgb, 1, 1), null, 'a dark LED');
  assert.equal(ledsPerDot(30, 375), 1);
  assert.ok(ledsPerDot(720, 375) > 1);
  assert.equal(slices(['#ff0000', 'url(x)']), 'conic-gradient(#ff0000 0deg 360deg)');
  assert.equal(slices(undefined), '');
});

test('Auto judges the device, not a covered window or a battery-saving screen', () => {
  const judge = (times) => {
    const j = new FrameJudge();
    return [j.check(times), j.check(times)];
  };
  const mix = (good, late, share) => Array.from({ length: 200 }, (_, i) => (i % 100 < share ? late : good));
  assert.deepEqual(judge(mix(16.7, 50, 30)), [false, true], 'two bad checks in a row');
  assert.deepEqual(judge(mix(16.7, 50, 10)), [false, false], 'a few late frames');
  assert.deepEqual(judge(mix(33.3, 34, 50)), [false, false], '30 frames a second, steadily');
  assert.deepEqual(judge(mix(70, 90, 50)), [false, true], 'always slow');
  assert.deepEqual(judge([1000, 1000, 1000, 1000]), [false, false], 'set aside by the browser');
  const j = new FrameJudge();
  j.check(mix(16.7, 50, 30));
  j.check(mix(16.7, 17, 0));
  assert.equal(j.check(mix(16.7, 50, 30)), false, 'not in a row');
});

test('Auto drops to Light once, and choosing Full ends it', () => {
  let frame;
  let clock = 0;
  const changes = [];
  let told = 0;
  const performance = createPerformance({ onChange: (light) => changes.push(light), onDropped: () => told++, requestFrame: (fn) => { frame = fn; }, wait: (fn) => fn(), isHidden: () => false });
  performance.watch();
  for (let i = 0; i < 800 && !told; i++) frame((clock += i % 3 ? 16 : 60));
  assert.deepEqual([performance.light, changes, told], [true, [true], 1]);
  performance.choose('full');
  assert.equal(performance.light, false);
});

test('a closed notice stays closed until its problem is over or changes', () => {
  const stored = new Map();
  const before = globalThis.localStorage;
  globalThis.localStorage = { getItem: (k) => stored.get(k) ?? null, setItem: (k, v) => stored.set(k, v) };
  try {
    const esp = { id: 'esp', text: 'ESP32 not found.' };
    const audio = { id: 'audio', text: 'No PC sound.' };
    const notices = createDismissed('test');
    notices.add(esp);
    assert.deepEqual(notices.open([esp, audio]), [audio]);
    assert.deepEqual(createDismissed('test').open([esp]), [], 'also after a reload');
    assert.deepEqual(notices.open([{ ...esp, text: 'Something new.' }]).length, 1);
    notices.add(esp);
    notices.open([]);
    assert.deepEqual(notices.open([esp]), [esp], 'it happened again');
  } finally {
    globalThis.localStorage = before;
  }
});

test('unconfirmed timing is followed only once it is switched on', () => {
  const message = { status: 'plain', lines: [], plain: ['a'], unconfirmed: [{ at: 1, text: 'a' }], useUnconfirmed: false };
  assert.deepEqual(shown(message), { status: 'plain', lines: [], plain: ['a'] });
  assert.deepEqual(shown({ ...message, useUnconfirmed: true }), { status: 'timed', lines: message.unconfirmed, plain: [] });
});

test('a line says which language it is in, for its letters and spacing', () => {
  assert.deepEqual(['ਸਤਰ ਇੱਕ।', 'पंक्ति', 'a line'].map(scriptLang), ['pa', 'hi', '']);
});

test('a lyrics delay moves the words later, on top of Delayed mode', () => {
  assert.equal(heardAt(20, { active: 2 }, 500), 17.5);
  assert.equal(heardAt(20, { active: 0 }, -750), 20.75);
  assert.equal(heardAt(1, null, 5000), 0);
});

test('long gaps get dots: the intro and a break, never a short pause or the end', () => {
  const lines = [{ at: 8, text: 'a' }, { at: 10, text: '' }, { at: 12, text: 'b' }, { at: 14, text: '' }, { at: 16, text: '' }, { at: 30, text: 'c' }, { at: 33, text: '' }];
  const got = withGaps(lines);
  assert.deepEqual(got.map((l) => [l.at, l.text, l.until]), [[0, '', 8], [8, 'a', undefined], [10, '', undefined], [12, 'b', undefined], [14, '', 30], [16, '', undefined], [30, 'c', undefined], [33, '', undefined]]);
  assert.equal(lines[0].at, 8, 'the lines given are left alone');
  assert.deepEqual(withGaps([{ at: 0, text: '' }, { at: 6, text: 'a' }])[0], { at: 0, text: '', until: 6 });
});

test('search forgives typos, unfinished words and other words for the same thing', () => {
  const entries = [
    { name: 'Find lyrics online', place: 'Common, Song info', about: 'Sends the title to LRCLIB' },
    { name: 'Strobe pattern', place: 'Light details', about: 'Power, rhythm' },
    { name: 'Power limit', place: 'Common, Power', about: '' },
    { name: 'Speakers', place: 'Music sources', about: 'Plays on every ticked speaker' },
    { name: 'Accent colour', place: 'Appearance', about: '' },
    { name: 'Dark', place: 'Appearance', about: '', choice: true },
    { name: 'Light', place: 'Appearance', about: '', choice: true },
    { name: 'Light timing', place: 'Sound', about: '' },
    { name: 'Delayed mode', place: 'Start here', about: 'Lines the lights up with the sound' },
    { name: 'Tempo', place: 'Menu', about: '' },
    { name: 'Every beat', place: 'Light details, Strobe pattern', about: '' },
    { name: 'Ask for a PIN', place: 'Common, Phone remote', about: '' },
  ];
  const first = (query) => search(entries, query)[0]?.name;
  assert.equal(first('lirics'), 'Find lyrics online');
  assert.equal(first('words'), 'Find lyrics online', 'a similar word');
  assert.equal(first('strobe patern'), 'Strobe pattern');
  assert.equal(first('blutooth'), 'Speakers', 'a mistyped similar word');
  assert.equal(first('color'), 'Accent colour');
  assert.equal(first('power'), 'Power limit', 'the name counts more than the explanation');
  assert.equal(first('dark mode'), 'Dark');
  assert.equal(first('light mode'), 'Light');
  assert.equal(first('bpm'), 'Tempo');
  assert.equal(first('pi'), 'Ask for a PIN');
  assert.deepEqual(search(entries, 'lyrics zebra'), [], 'every word has to fit');
  assert.deepEqual([search(entries, '  '), search(entries, 'xqzw')], [[], []]);
  assert.deepEqual([typos('strobe', 'strobe'), typos('stobre', 'strobe'), typos('', 'ab')], [0, 2, 2]);
  assert.equal(typos('delya', 'delay'), 1, 'two letters swapped');
});

test('a far way back to the song takes longer, within reason', () => {
  assert.equal(glideTime(0), 600);
  assert.equal(glideTime(-400), 700);
  assert.equal(glideTime(9000), 1100);
});
