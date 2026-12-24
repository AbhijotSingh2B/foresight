import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Setup, readMicrophoneAccess, readRegistry } from '../setup.js';
import { buildChecklist, combineConsent, parseConsent, remaining } from '../setup-checks.js';
import { loadStore } from '../settings.js';
import { parse } from './fakes.js';

const setupData = (extra = {}) => ({ done: false, answered: [], speakerKind: '', ...extra });
const base = (extra = {}) => ({
  wled: { connected: true, host: '192.168.1.50', name: 'WLED', count: 30, output: true, live: true, override: false, maxMilliamps: 0 },
  audio: { ok: true, device: 'CABLE Output' },
  delay: { on: true, seconds: 1.5, ready: true, active: 1.5, input: 'CABLE Output', problem: '' },
  power: { limit: 0, device: 0 },
  genre: { on: true },
  timing: { delayed: 0 },
  previewStrip: { perMetre: 30, metres: 1 },
  speakers: { cable: true, list: [] },
  airplay: { on: false, name: 'Light show', status: 'off' },
  phone: { on: false },
  mic: 'allowed',
  setup: setupData(),
  scan: { running: false, found: [] },
  local: true,
  ...extra,
});
const get = (items, id) => items.find((i) => i.id === id);

test('registry text: Allow, Deny and anything else', () => {
  assert.equal(parseConsent('\r\nHKEY\\x\r\n    Value    REG_SZ    Deny\r\n'), 'denied');
  assert.equal(parseConsent('    Value    REG_SZ    Allow'), 'allowed');
  assert.equal(parseConsent('ERROR: The system was unable to find the specified registry key'), 'unknown');
  assert.equal(parseConsent(undefined), 'unknown');
  assert.equal(combineConsent(['allowed', 'denied', 'unknown']), 'denied');
  assert.equal(combineConsent(['unknown', 'allowed']), 'allowed');
  assert.equal(combineConsent(['unknown']), 'unknown');
});

test('reading the registry only runs reg query and never off Windows', async () => {
  const calls = [];
  const run = (cmd, args, opts, cb) => { calls.push([cmd, ...args]); cb(null, '    Value    REG_SZ    Deny'); };
  assert.equal(await readRegistry('HKCU\\x', { run, platform: 'linux' }), '');
  assert.equal(calls.length, 0);
  assert.match(await readRegistry('HKCU\\x', { run, platform: 'win32' }), /Deny/);
  assert.deepEqual(calls[0], ['reg', 'query', 'HKCU\\x', '/v', 'Value']);
  assert.equal(await readMicrophoneAccess(async () => '    Value    REG_SZ    Deny'), 'denied');
  assert.equal(await readMicrophoneAccess(async () => ''), 'unknown');
});

test('microphone privacy off with the cable is the one clear problem, with the fix and a link', () => {
  const mic = get(buildChecklist(base({ mic: 'denied', audio: { ok: true } })), 'mic');
  assert.equal(mic.status, 'problem');
  assert.match(mic.line, /Microphone access/);
  assert.match(mic.line, /desktop apps/);
  assert.deepEqual(mic.actions.map((a) => a.id), ['recheck']);
  assert.equal(mic.link, 'ms-settings:privacy-microphone');
  // No cable and the PC's sound is heard: the privacy switch does not matter.
  assert.equal(get(buildChecklist(base({ mic: 'denied', speakers: { cable: false, list: [] } })), 'mic'), undefined);
});

test('no ESP32: a problem with a Find button; scanning and results change the line', () => {
  const none = get(buildChecklist(base({ wled: { connected: false } })), 'strip');
  assert.equal(none.status, 'problem');
  assert.deepEqual(none.actions.map((a) => a.id), ['scan']);
  assert.match(get(buildChecklist(base({ wled: { connected: false }, scan: { running: true, found: [] } })), 'strip').line, /Looking/);
  assert.deepEqual(get(buildChecklist(base({ wled: { connected: false }, scan: { running: true, found: [] } })), 'strip').actions, []);
  assert.match(get(buildChecklist(base({ wled: { connected: false }, scan: { running: false, found: [{ host: '1.2.3.4' }] } })), 'strip').line, /Pick your ESP32/);
});

test('ESP32 found: the LED count from WLED is offered as the length, density asked once', () => {
  const ask = get(buildChecklist(base()), 'strip');
  assert.equal(ask.status, 'todo');
  assert.match(ask.line, /30 LEDs \(read from WLED\), about 1 m at 30 per metre/);
  assert.deepEqual(ask.actions.map((a) => a.id), ['perMetre:30', 'perMetre:60', 'perMetre:96', 'perMetre:144']);
  const long = get(buildChecklist(base({ wled: { ...base().wled, count: 90 }, previewStrip: { perMetre: 60, metres: 1 } })), 'strip');
  assert.match(long.line, /about 1\.5 m at 60 per metre/);
  assert.equal(get(buildChecklist(base({ setup: setupData({ answered: ['strip'] }) })), 'strip').status, 'ok');
});

test('sending: off, overridden and fine each have their own line', () => {
  const w = base().wled;
  assert.deepEqual(get(buildChecklist(base({ wled: { ...w, output: false } })), 'send').actions.map((a) => a.id), ['output-on']);
  assert.deepEqual(get(buildChecklist(base({ wled: { ...w, override: true } })), 'send').actions.map((a) => a.id), ['reconnect']);
  assert.equal(get(buildChecklist(base()), 'send').status, 'ok');
  assert.equal(get(buildChecklist(base({ wled: { connected: false } })), 'send'), undefined);
});

test('power: asks for the supply unless a limit exists on either side', () => {
  assert.deepEqual(get(buildChecklist(base()), 'power').actions.map((a) => a.id), ['power:1000', 'power:2000', 'power:3000']);
  assert.equal(get(buildChecklist(base({ power: { limit: 1500, device: 0 } })), 'power').status, 'ok');
  assert.equal(get(buildChecklist(base({ wled: { ...base().wled, maxMilliamps: 850 } })), 'power').status, 'ok');
});

test('sound: no cable is optional, a quiet cable names where to send music, delay off offers the switch', () => {
  const noCable = buildChecklist(base({ speakers: { cable: false, list: [] }, delay: { on: false, problem: "VB-CABLE isn't installed" } }));
  assert.equal(get(noCable, 'cable').status, 'todo');
  assert.equal(get(noCable, 'cable').optional, true);
  assert.equal(get(noCable, 'route'), undefined);
  const quiet = get(buildChecklist(base({ delay: { on: true, problem: 'Nothing is playing into CABLE Input, so lights aren\'t ahead of the music' } })), 'route');
  assert.equal(quiet.status, 'problem');
  assert.match(quiet.line, /Volume mixer/);
  const off = get(buildChecklist(base({ delay: { on: false, problem: '' } })), 'route');
  assert.deepEqual(off.actions.map((a) => a.id), ['delay-on']);
  assert.equal(get(buildChecklist(base()), 'route').status, 'ok');
  assert.equal(get(buildChecklist(base({ audio: { ok: false, message: 'No loopback device' } })), 'hear').status, 'problem');
});

test('speakers: the question, the answer, and a saved preset', () => {
  const ask = get(buildChecklist(base()), 'speakers');
  assert.equal(ask.status, 'todo');
  assert.deepEqual(ask.actions.map((a) => a.id), ['speaker:wired', 'speaker:bluetooth', 'speaker:tv']);
  const done = get(buildChecklist(base({ setup: setupData({ answered: ['speakers'], speakerKind: 'bluetooth' }), timing: { delayed: 200 } })), 'speakers');
  assert.equal(done.status, 'ok');
  assert.match(done.line, /200 ms later/);
  const preset = get(buildChecklist(base({ speakers: { cable: true, list: [{ name: 'JBL', preset: { seconds: 1.5, delayedMs: 180 } }] } })), 'speakers');
  assert.match(preset.line, /JBL/);
});

test('optional questions: genre, AirPlay and phone ask once; a phone gets no PIN line', () => {
  const items = buildChecklist(base());
  assert.deepEqual(get(items, 'genre').actions.map((a) => a.id), ['genre-on', 'genre-off']);
  assert.deepEqual(get(items, 'airplay').actions.map((a) => a.id), ['airplay-on', 'answer:airplay']);
  assert.deepEqual(get(items, 'phone').actions.map((a) => a.id), ['phone-on', 'answer:phone']);
  const on = get(buildChecklist(base({ phone: { on: true, url: 'http://192.168.1.5:4101', pinRequired: true, pin: '123456' } })), 'phone');
  assert.match(on.line, /123456/);
  assert.equal(get(buildChecklist(base({ local: false, phone: null })), 'phone'), undefined);
  assert.equal(get(buildChecklist(base({ airplay: { status: 'missing', exe: 'C:/x/uxplay.exe', name: 'Light show' } })), 'airplay').actions[0].id, 'answer:airplay');
  assert.equal(get(buildChecklist(base({ genre: { on: false }, setup: setupData({ answered: ['genre'] }) })), 'genre').status, 'ok');
});

test('launcher card: asked once, PC only, mentions the shortcut script', () => {
  const ask = get(buildChecklist(base()), 'launcher');
  assert.equal(ask.status, 'todo');
  assert.match(ask.line, /Make shortcuts/);
  assert.deepEqual(ask.actions.map((a) => a.id), ['make-shortcuts', 'answer:launcher']);
  assert.equal(get(buildChecklist(base({ setup: setupData({ answered: ['launcher'] }) })), 'launcher').status, 'ok');
  assert.equal(get(buildChecklist(base({ local: false })), 'launcher'), undefined);
  assert.deepEqual(parse({ type: 'setupAnswer', id: 'launcher' }), { type: 'setupAnswer', id: 'launcher' });
});

test('phone card: a QR code to the plain address by default, a PIN only when asked for', () => {
  const qr = get(buildChecklist(base({ phone: { on: true, url: 'http://192.168.1.20:4101', pinRequired: false } })), 'phone');
  assert.equal(qr.qr, 'http://192.168.1.20:4101', 'the code holds the plain address');
  assert.match(qr.line, /scan this QR code/);
  assert.ok(!/PIN/.test(qr.line));
  assert.deepEqual(qr.actions.map((a) => a.id), ['phone-off', 'phone-pin-on']);
  const pin = get(buildChecklist(base({ phone: { on: true, url: 'http://192.168.1.20:4101', pinRequired: true, pin: '123456' } })), 'phone');
  assert.equal(pin.qr, 'http://192.168.1.20:4101');
  assert.match(pin.line, /PIN 123456/);
  assert.deepEqual(pin.actions.map((a) => a.id), ['phone-off', 'phone-pin-off']);
  assert.deepEqual(parse({ type: 'phonePin', on: true }), { type: 'phonePin', on: true });
  assert.equal(parse({ type: 'phonePin', on: 'yes' }), null);
});

test('remaining counts everything that is not done', () => {
  assert.equal(remaining([{ status: 'ok' }, { status: 'todo' }, { status: 'problem' }]), 2);
});

test('messages: only well formed setup messages get through', () => {
  assert.deepEqual(parse({ type: 'setupScan' }), { type: 'setupScan' });
  assert.deepEqual(parse({ type: 'setupRecheck' }), { type: 'setupRecheck' });
  assert.deepEqual(parse({ type: 'setupUse', host: '192.168.1.50' }), { type: 'setupUse', host: '192.168.1.50' });
  for (const host of ['192.168.1.999', 'evil.example.com', '1.2.3', 5, null, '192.168.1.1/x']) assert.equal(parse({ type: 'setupUse', host }), null);
  assert.deepEqual(parse({ type: 'setupAnswer', id: 'genre' }), { type: 'setupAnswer', id: 'genre' });
  assert.equal(parse({ type: 'setupAnswer', id: 'format-disk' }), null);
  assert.deepEqual(parse({ type: 'setupSpeaker', kind: 'bluetooth' }), { type: 'setupSpeaker', kind: 'bluetooth' });
  assert.equal(parse({ type: 'setupSpeaker', kind: 'toString' }), null);
  assert.deepEqual(parse({ type: 'setupDone', on: true }), { type: 'setupDone', on: true });
  assert.equal(parse({ type: 'setupDone', on: 'yes' }), null);
});

function rig({ found = [], status = { connected: true, host: '192.168.1.60', mac: 'aabb' } } = {}) {
  const store = { data: { setup: setupData(), device: { host: '', mac: '' } }, saved: 0, save() { this.saved++; } };
  const calls = [];
  const loop = {
    audioInfo: { ok: true }, delayInfo: { on: false, seconds: 1.5, problem: '' },
    setDelay: (...a) => calls.push(['delay', ...a]), setTiming: (...a) => calls.push(['timing', ...a]),
    state: () => ({ wled: { connected: false }, audio: { ok: true }, delay: { on: false }, power: {}, genre: {}, timing: {}, previewStrip: {} }),
  };
  const device = { scan: async () => found, retarget: async (host) => ({ ...status, host }) };
  const logs = [];
  const setup = new Setup({ store, loop, device, readMic: async () => 'denied', log: (m) => logs.push(m) });
  return { setup, store, calls, logs };
}

test('Setup: scan lists devices, and only a listed device can be chosen and remembered', async () => {
  const r = rig({ found: [{ host: '192.168.1.60', name: 'WLED', count: 30 }] });
  const events = [];
  r.setup.on('change', () => events.push('c'));
  await r.setup.scan();
  assert.equal(r.setup.info(true).scan.found.length, 1);
  assert.equal(r.setup.info(false).scan.found.length, 0, 'a phone is not shown the device list');
  assert.equal(await r.setup.useDevice('10.0.0.9'), false);
  assert.equal(await r.setup.useDevice('192.168.1.60'), true);
  assert.deepEqual(r.store.data.device, { host: '192.168.1.60', mac: 'aabb' });
  assert.ok(events.length >= 1);
});

test('Setup: answers are kept once, the speaker choice sets Delayed mode and the light offset', () => {
  const r = rig();
  r.setup.answer('genre');
  r.setup.answer('genre');
  r.setup.answer('nonsense');
  assert.deepEqual(r.store.data.setup.answered, ['genre']);
  r.setup.setSpeakerKind('bluetooth');
  assert.deepEqual(r.calls, [['delay', true, 1.5], ['timing', 'delayed', 200]]);
  assert.equal(r.store.data.setup.speakerKind, 'bluetooth');
  assert.ok(r.store.data.setup.answered.includes('speakers'));
  r.setup.setSpeakerKind('nope');
  assert.equal(r.calls.length, 2);
  assert.equal(r.setup.info().first, false);
  r.setup.setDone(true);
  assert.equal(r.setup.info().done, true);
});

test('Setup: recheck reads the microphone switches once at a time', async () => {
  const r = rig();
  await Promise.all([r.setup.recheck(), r.setup.recheck()]);
  assert.equal(r.setup.info().mic, 'denied');
});

test('settings: setup answers are cleaned when loaded', () => {
  const dir = new URL('./', import.meta.url);
  void dir;
  const store = loadStore('Z:/definitely/missing/settings.json');
  assert.deepEqual(store.data.setup, { done: false, answered: [], speakerKind: '' });
  assert.equal(store.fresh, true, 'no settings file means first run');
});

test('Make shortcuts runs the script once for the Desktop, never with start at login, and answers the card', () => {
  const r = rig();
  const runs = [];
  let finish;
  r.setup.run = (cmd, args, opts, cb) => { runs.push([cmd, ...args]); finish = cb; };
  r.setup.platform = 'win32';
  r.setup.makeShortcuts();
  r.setup.makeShortcuts();
  assert.equal(runs.length, 1, 'a second press while it runs does nothing');
  assert.match(runs[0].at(-1), /launcher[\\/]make-shortcuts\.ps1$/);
  assert.ok(!runs[0].includes('-StartAtLogin'));
  assert.equal(r.setup.info().shortcuts.state, 'running');
  finish(null);
  assert.equal(r.setup.info().shortcuts.state, 'done');
  assert.ok(r.store.data.setup.answered.includes('launcher'));
  r.setup.makeShortcuts();
  finish(new Error('boom'));
  assert.match(r.setup.info().shortcuts.message, /boom/);
  r.setup.platform = 'linux';
  r.setup.makeShortcuts();
  assert.match(r.setup.info().shortcuts.message, /only be made on Windows/);
  assert.deepEqual(parse({ type: 'setupShortcuts' }), { type: 'setupShortcuts' });
});

test('buttons that were dead now have an answer: Delayed mode problems offer Turn off, streaming can be stopped', () => {
  const route = get(buildChecklist(base({ delay: { on: true, problem: "Nothing is playing into CABLE Input, so lights aren't ahead" } })), 'route');
  assert.deepEqual(route.actions.map((a) => a.id), ['delay-off']);
  assert.ok(get(buildChecklist(base({ delay: { on: true, problem: 'The audio helper stopped' } })), 'route').actions.some((a) => a.id === 'delay-off'));
  assert.deepEqual(get(buildChecklist(base()), 'send').actions.map((a) => a.id), ['output-off']);
  assert.deepEqual(get(buildChecklist(base()), 'launcher').actions.map((a) => a.id), ['make-shortcuts', 'answer:launcher']);
});

test('a muted cable gets its own guide item', () => {
  const problem = 'Windows has CABLE Output muted, so the show and your speakers get silence.';
  const route = get(buildChecklist(base({ speakers: { cable: true, list: [] }, delay: { on: true, ready: true, problem } })), 'route');
  assert.equal(route.status, 'problem');
  assert.equal(route.title, 'Unmute CABLE Output');
  assert.match(route.line, /mmsys\.cpl/);
});
