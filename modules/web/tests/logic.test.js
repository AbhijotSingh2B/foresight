import test from 'node:test';
import assert from 'node:assert/strict';
import { diffusedRows, paintDiffused, spotMap } from '../strip/diffuser.js';
import { fillWidth, packageSide } from '../strip/strip-art.js';
import { joinFrames, layoutStacked, toDisplay, decodeFrame, layoutLeds } from '../core/frames.js';
import { BatchSender, SettingSync } from '../core/sync.js';
import { keyAction } from '../core/keys.js';
import { accentFor, contrastOnDark, onAccent } from '../core/color.js';
import { editorHint, flashText, patternSteps } from '../core/format.js';
import { airplayText, connectionText, delayIndicator, delayText } from '../core/status.js';
import { beatPulse, bpmText, currentText, problems, songText } from '../core/status.js';
import { effectOptions, lookActive, prettyName, reconnectDelay, wsUrl } from '../core/format.js';

test('decodeFrame reads view and count and rejects bad lengths', () => {
  const frame = decodeFrame(Uint8Array.from([2, 1, 2, 3, 4, 5, 6]).buffer);
  assert.equal(frame.view, 2);
  assert.equal(frame.count, 2);
  assert.deepEqual([...frame.rgb], [1, 2, 3, 4, 5, 6]);
  assert.equal(decodeFrame(Uint8Array.from([2, 1, 2]).buffer), null);
  assert.equal(decodeFrame(Uint8Array.from([9, 1, 2, 3]).buffer), null);
});

test('layoutLeds keeps every LED inside the canvas and folds long strips', () => {
  for (const [count, width, height] of [[1, 300, 100], [30, 375, 117], [500, 375, 117], [500, 900, 340], [150, 1200, 400]]) {
    const { xs, ys, rows, radius } = layoutLeds(count, width, height);
    assert.equal(xs.length, count);
    assert.ok(radius >= 1);
    for (let i = 0; i < count; i++) {
      assert.ok(xs[i] > 0 && xs[i] < width, `x ${count}`);
      assert.ok(ys[i] > 0 && ys[i] < height * 0.8, `y ${count}`);
    }
    if (count === 30 && width === 375) assert.equal(rows, 1);
    if (count === 500 && width === 375) assert.ok(rows > 1);
  }
});

test('layoutLeds keeps neighbours adjacent when the strip wraps', () => {
  const { xs, ys, perRow } = layoutLeds(500, 375, 117);
  assert.ok(Math.abs(xs[perRow] - xs[perRow - 1]) < 1);
  assert.ok(ys[perRow] > ys[perRow - 1]);
});

test('a strip of known length draws one row a metre, as long at any density', () => {
  for (const [width, height] of [[315, 80], [1060, 88]]) {
    for (const metres of [1, 2, 5]) {
      const lengths = [30, 60, 96, 144].map((perMetre) => {
        const { xs, ys, rows, perRow, board } = layoutLeds(perMetre * metres, width, height, metres);
        assert.equal(board, layoutLeds(30 * metres, width, height, metres).board, 'as thick at any density');
        assert.deepEqual([rows, perRow], [metres, perMetre]);
        assert.ok([...xs].every((x) => x > 0 && x < width) && [...ys].every((y) => y > 0 && y < height));
        const pitch = xs[1] - xs[0];
        return xs[perMetre - 1] - xs[0] + pitch;
      });
      for (const length of lengths) assert.ok(Math.abs(length - lengths[0]) < 0.5, `${metres} m at ${width}: ${lengths}`);
    }
  }
});

test('diffused: soft spots at 30 a metre, almost none at 60, none at 144', () => {
  const ripple = (perMetre) => {
    const { map, width, height } = spotMap(perMetre, perMetre, perMetre * 12);
    const middle = [...map.slice(width * ((height - 1) / 2), width * ((height + 1) / 2))].slice(width * 0.2, width * 0.8);
    return 1 - Math.min(...middle) / Math.max(...middle);
  };
  assert.ok(ripple(30) > 0.2 && ripple(30) < 0.55, `30: ${ripple(30)}`);
  assert.ok(ripple(60) > 0.02 && ripple(60) < 0.12, `60: ${ripple(60)}`);
  assert.ok(ripple(144) < 0.01, `144: ${ripple(144)}`);
});

test('diffused: one row a metre, every LED once, its colour at its place', () => {
  assert.deepEqual(diffusedRows([60], 2), [[30, 30]]);
  assert.deepEqual(diffusedRows([30, 30], null), [[30], [30]]);
  assert.deepEqual(diffusedRows([31], 2), [[16, 15]]);
  const spots = spotMap(3, 30, 36);
  const data = new Uint8ClampedArray(36 * spots.height * 4);
  paintDiffused(data, spots, [0, 0, 0, 255, 0, 0, 0, 255, 0, 0, 0, 255], 1, 3); // red, green, blue after one LED of another row
  const middle = (x) => { const o = (Math.floor(spots.height / 2) * 36 + x) * 4; return [...data.slice(o, o + 3)]; };
  for (const [x, c] of [[6, 0], [18, 1], [30, 2]]) assert.equal(middle(x).indexOf(Math.max(...middle(x))), c);
});

function fakeClock() {
  const clock = { time: 0, timers: [] };
  clock.now = () => clock.time;
  clock.setTimer = (fn, ms) => { const timer = { fn, at: clock.time + ms }; clock.timers.push(timer); return timer; };
  clock.clearTimer = (timer) => { clock.timers = clock.timers.filter((t) => t !== timer); };
  clock.advance = (ms) => {
    const end = clock.time + ms;
    for (;;) {
      const next = clock.timers.filter((t) => t.at <= end).sort((a, b) => a.at - b.at)[0];
      if (!next) break;
      clock.timers = clock.timers.filter((t) => t !== next);
      clock.time = next.at;
      next.fn();
    }
    clock.time = end;
  };
  return clock;
}

test('BatchSender sends at most about 15 times a second and keeps the latest values', () => {
  const clock = fakeClock();
  const sent = [];
  const sender = new BatchSender((patch) => sent.push([clock.time, patch]), clock);
  for (let t = 0; t < 1000; t += 5) {
    sender.push({ brightness: t / 1000 });
    clock.advance(5);
  }
  clock.advance(200);
  for (let i = 1; i < sent.length; i++) assert.ok(sent[i][0] - sent[i - 1][0] >= 66, 'gap');
  assert.ok(sent.length >= 12);
  assert.equal(sent.at(-1)[1].brightness, 0.995);
  assert.equal(sent[0][0], 0);
});

test('BatchSender works with timers as strict as a browser\'s', async () => {
  const real = globalThis.setTimeout;
  globalThis.setTimeout = function strictTimeout(...args) {
    if (this !== undefined && this !== globalThis) throw new TypeError('Illegal invocation');
    return real(...args);
  };
  try {
    const sent = [];
    const sender = new BatchSender((patch) => sent.push(patch), { interval: 5 });
    sender.push({ style: 'legacy' });
    sender.push({ theme: 'sunset' });
    await new Promise((resolve) => real(resolve, 30));
    assert.deepEqual(sent, [{ style: 'legacy' }, { theme: 'sunset' }]);
  } finally {
    globalThis.setTimeout = real;
  }
});

test('BatchSender merges different keys into one message', () => {
  const clock = fakeClock();
  const sent = [];
  const sender = new BatchSender((patch) => sent.push(patch), clock);
  sender.push({ a: 1 });
  sender.push({ b: 2 });
  sender.push({ c: 3 });
  clock.advance(100);
  assert.deepEqual(sent, [{ a: 1 }, { b: 2, c: 3 }]);
});

test('SettingSync ignores older server values while the user is editing', () => {
  const clock = fakeClock();
  const sync = new SettingSync({ now: clock.now });
  sync.edit('brightness', 0.5);
  assert.deepEqual(sync.merge({ brightness: 0.3, energy: 0.1 }), { energy: 0.1 });
  clock.time = 500;
  assert.deepEqual(sync.merge({ brightness: 0.5 }), { brightness: 0.5 });
  assert.deepEqual(sync.merge({ brightness: 0.3 }), { brightness: 0.3 });
});

test('SettingSync accepts the server value again after the hold expires', () => {
  const clock = fakeClock();
  const sync = new SettingSync({ now: clock.now, holdMs: 1000 });
  sync.edit('theme', 'neon');
  clock.time = 1001;
  assert.deepEqual(sync.merge({ theme: 'ocean' }), { theme: 'ocean' });
});

const key = (k, extra = {}) => ({ key: k, target: { tagName: 'BODY' }, ...extra });

test('keyAction maps shortcuts and ignores typing and meaningful focus', () => {
  assert.deepEqual(keyAction(key(' ')), { pad: 'strobe', hold: true });
  assert.deepEqual(keyAction(key('B')), { pad: 'blackout', hold: true });
  assert.deepEqual(keyAction(key('c')), { pad: 'burst' });
  assert.deepEqual(keyAction(key('d')), { pad: 'drop' });
  assert.deepEqual(keyAction(key('t')), { tap: true });
  assert.equal(keyAction(key('x')), null);
  assert.equal(keyAction(key('c', { ctrlKey: true })), null);
  assert.equal(keyAction(key('b', { target: { tagName: 'INPUT', type: 'text' } })), null);
  assert.equal(keyAction(key('b', { target: { tagName: 'DIV', isContentEditable: true } })), null);
  assert.equal(keyAction(key(' ', { target: { tagName: 'BUTTON', dataset: {} } })), null);
  assert.equal(keyAction(key(' ', { target: { tagName: 'INPUT', type: 'checkbox' } })), null);
  assert.deepEqual(keyAction(key(' ', { target: { tagName: 'BUTTON', dataset: { pad: 'strobe' } } })), { pad: 'strobe', hold: true });
  assert.deepEqual(keyAction(key('b', { target: { tagName: 'BUTTON', dataset: {} } })), { pad: 'blackout', hold: true });
  assert.deepEqual(keyAction(key(' ', { target: { tagName: 'INPUT', type: 'range' } })), { pad: 'strobe', hold: true });
});

test('accentFor gives a readable accent for every hue and a neutral fallback', () => {
  for (let h = 0; h < 360; h += 10) {
    const [r, g, b] = [0, 8, 4].map((n) => {
      const k = (n + h / 30) % 12;
      return Math.round((0.5 - 0.5 * Math.max(-1, Math.min(k - 3, 9 - k, 1))) * 255);
    });
    const hex = `#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
    const accent = accentFor([hex]);
    assert.match(accent.hex, /^#[0-9a-f]{6}$/);
    assert.ok(contrastOnDark(accent.rgb) >= 4.5, `${hex} -> ${accent.hex}`);
  }
  assert.equal(accentFor(['nope', 'url(x)']).hex, '#c8c8d0');
  assert.equal(accentFor(undefined).hex, '#c8c8d0');
});

test('beatPulse flashes on the beat, fades, and marks bar starts', () => {
  const state = { beat: 4, bpm: 120 };
  assert.equal(beatPulse(state, 0, 0).level, 1);
  assert.equal(beatPulse(state, 0, 0).accent, true);
  assert.ok(beatPulse(state, 0, 250).level < 0.1);
  assert.equal(beatPulse({ beat: 5, bpm: 120 }, 0, 0).accent, false);
  assert.equal(beatPulse({ beat: 5, bpm: 0 }, 0, 0).level, 0);
  assert.equal(beatPulse({ beat: true, bpm: 120 }, 0, 0).level, 1);
  assert.equal(beatPulse(null, 0, 0).level, 0);
});

test('songText explains what the app knows about the song', () => {
  const learning = (state) => songText(state).learning;
  assert.equal(learning({ song: { title: 'A' } }), 'New song, learning it now');
  assert.equal(learning({ song: { title: 'A', known: true, drops: 2 } }), 'Remembers 2 drops');
  assert.equal(learning({ song: { title: 'A', known: true, drops: [1] } }), 'Remembers 1 drop');
  assert.equal(learning({ song: { title: 'A', known: true, mapped: true, drops: 2 } }), 'Song learned, 2 drops');
  assert.equal(learning({ song: { title: 'A', mapped: true } }), 'Song learned');
  assert.equal(learning({ refining: true, song: { title: 'A', known: true } }), 'Studying the last song');
  assert.equal(learning({ song: null }), '');
  assert.equal(learning({ song: null, refining: true }), 'Studying the last song');
  assert.equal(songText({ song: { title: '<b>x</b>', artist: 'Y', playing: false } }).artist, 'Y · paused');
});

test('status texts handle missing data', () => {
  assert.equal(bpmText({}).value, '--');
  assert.equal(bpmText({ bpm: 127.6, locked: true }).value, '128');
  assert.equal(currentText(undefined).value, '--');
  assert.match(currentText({ milliamps: 850, limited: 0.25 }).note, /dimmed 25%/);
  assert.equal(currentText({ milliamps: 400, limited: 0 }).note, '');
});

test('problems reports connection loss before anything else', () => {
  assert.equal(problems('lost', { audio: { ok: false } })[0].level, 'error');
  assert.equal(problems('connecting', null)[0].level, 'info');
  const live = problems('live', { audio: { ok: false, message: 'No speakers' }, wled: { connected: false } });
  assert.deepEqual(live.map((p) => p.id), ['audio', 'esp']);
  assert.deepEqual(problems('live', { audio: { ok: true }, wled: { connected: true } }), []);
});

test('format helpers', () => {
  assert.equal(prettyName('slow-burn_x'), 'Slow burn x');
  assert.deepEqual(effectOptions(['pulse']).map((o) => o.value), ['auto', 'pulse']);
  assert.deepEqual(effectOptions([{ id: 'auto', name: 'Auto' }, { id: 'a' }]).map((o) => o.label), ['Auto', 'A']);
  assert.equal(lookActive({ settings: { theme: 'neon', brightness: 0.9 } }, { theme: 'neon', brightness: 0.9 }), true);
  assert.equal(lookActive({ settings: { theme: 'neon' } }, { theme: 'ocean' }), false);
  assert.equal(lookActive({ settings: {} }, {}), false);
  assert.equal(wsUrl({ protocol: 'https:', host: 'a:1' }), 'wss://a:1/live');
  assert.equal(wsUrl({ protocol: 'http:', host: 'a:1' }), 'ws://a:1/live');
  assert.ok(reconnectDelay(0) < reconnectDelay(3) && reconnectDelay(50) === 3000);
});

test('preview frames are gamma-encoded for a screen without changing the source', () => {
  const source = Uint8Array.of(0, 13, 255);
  assert.deepEqual([...toDisplay(source)], [0, 66, 255]);
  assert.deepEqual([...source], [0, 13, 255]);
});

test('comparison stacks strips in order and shows a missing one as dark', () => {
  const { counts, rgb } = joinFrames([{ count: 2, rgb: Uint8Array.of(1, 2, 3, 4, 5, 6) }, undefined, { count: 1, rgb: Uint8Array.of(7, 8, 9) }]);
  assert.deepEqual(counts, [2, 2, 1]);
  assert.deepEqual([...rgb], [1, 2, 3, 4, 5, 6, 0, 0, 0, 0, 0, 0, 7, 8, 9]);
  const { xs, ys } = layoutStacked(counts, 300, 150);
  assert.equal(xs.length, 5);
  assert.ok(ys[1] < 50 && ys[2] > 50 && ys[3] < 100 && ys[4] > 100);
});

test('text on the accent flips from dark to white with luminance and stays readable', () => {
  for (const light of ['#9ccbff', '#d4ff5c', '#6ef0c4', '#ff8a7a']) assert.equal(onAccent(light), '#0b0c0e', light);
  for (const dark of ['#2a4bd7', '#5b1a8a', '#000000']) assert.equal(onAccent(dark), '#ffffff', dark);
});

test('flashText says how often the pattern flashes', () => {
  assert.match(flashText('off', null, 120), /off/);
  assert.equal(flashText('soft', 'x...x...x...x...', 120), 'About 2 flashes a second');
  assert.equal(flashText('full', 'xxxxxxxxxxxxxxxx', 200), 'About 10 flashes a second, some left out');
  assert.equal(flashText('soft', null, 120), 'Flashes follow the song, 4 a second at most');
});

test('patternSteps and editorHint cover fixed, fast, custom and auto patterns', () => {
  const list = [{ id: 'beat', steps: 'x...x...x...x...' }, { id: 'auto' }];
  assert.equal(patternSteps('beat', list, null), 'x...x...x...x...');
  assert.equal(patternSteps('fast', list, null), 'xxxxxxxxxxxxxxxx');
  assert.equal(patternSteps('custom', list, '..x.............'), '..x.............');
  assert.equal(patternSteps('auto', list, null), null);
  assert.match(editorHint('auto', null), /follows the song/);
});

test('connectionText and delayText', () => {
  assert.equal(connectionText('lost', null).level, 'error');
  assert.equal(connectionText('live', { wled: { connected: true, output: false } }).text, 'LED strip paused');
  assert.equal(delayText(undefined), '');
  assert.equal(delayText({ on: true, ready: true, active: true, seconds: 1.5, input: 'CABLE Output' }), 'Sound delayed by 1.5 s, from CABLE Output.');
  assert.equal(delayText({ on: true, problem: 'No cable', seconds: 1 }), '');
});

test('delayIndicator states', () => {
  assert.equal(delayIndicator(undefined), null);
  assert.equal(delayIndicator({ on: false, seconds: 1.5 }), null);
  assert.deepEqual(delayIndicator({ on: true, ready: false, active: 0, seconds: 1.5 }), { level: 'warn', text: 'Filling\u2026', title: 'The delay line is filling' });
  assert.equal(delayIndicator({ on: true, ready: true, active: 0, seconds: 1.5 }).level, 'warn');
  const ok = delayIndicator({ on: true, ready: true, active: 1.5, seconds: 1.5 });
  assert.equal(ok.level, 'ok');
  assert.equal(ok.text, 'Delayed 1.5 s');
  assert.deepEqual(delayIndicator({ on: true, problem: 'No cable', seconds: 1 }), { level: 'error', text: 'Delay problem', title: 'No cable' });
});

test('airplayText states', () => {
  const base = { on: true, name: 'Light show', device: '', problem: '', exe: 'C:\\x\\uxplay.exe' };
  assert.equal(airplayText(null), '');
  assert.equal(airplayText({ ...base, on: false, status: 'off' }), 'Off.');
  assert.equal(airplayText({ ...base, status: 'starting' }), 'Starting.');
  assert.match(airplayText({ ...base, status: 'ready' }), /Light show/);
  assert.equal(airplayText({ ...base, status: 'playing', device: 'Abhi iPhone' }), 'Playing from Abhi iPhone.');
  assert.match(airplayText({ ...base, status: 'missing' }), /Not installed.*uxplay\.exe/);
});

test('Realistic strip: every strip fills the width, its rows lie evenly, and LEDs never touch', () => {
  for (const [counts, metres, width, height] of [[[30], null, 1100, 64], [[120], 2, 1100, 64], [[60, 60], 1, 300, 80], [[1], null, 300, 64], [[500], null, 300, 64]]) {
    const layout = layoutStacked(counts, width, height, metres);
    const { radius, room } = fillWidth(layout, counts, width, height);
    const { xs, ys } = layout;
    const side = packageSide(radius);
    for (let i = 0; i < xs.length; i++) assert.ok(xs[i] >= 0 && xs[i] <= width && ys[i] - side / 2 >= 0 && ys[i] + side / 2 <= height, `LED ${i} of ${counts}`);
    if (xs.length > 1) {
      assert.ok(Math.max(...xs) - Math.min(...xs) > width * 0.9, `${counts} fill the bar`);
      assert.ok(Math.abs(xs[1] - xs[0]) >= side, `${counts} do not touch`);
    }
    const rows = [...new Set(ys.subarray(0, counts[0]))].sort((a, b) => a - b);
    rows.slice(1).forEach((y, i) => assert.ok(Math.abs(y - rows[i] - room) < 0.01, `${counts} rows are ${room} apart`));
  }
});
