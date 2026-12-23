import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { test } from 'node:test';
import { Speakers, cleanPresets, cleanSpeakers, validSpeakerList } from '../speakers.js';
import { parseMessage } from '../messages.js';

const ID = '{0.0.0.00000000}.{42efeb85-679f-4fae-9312-8c448dd55975}';

function rig({ list = [], cableGraceMs = 5 } = {}) {
  const store = { data: { speakers: list }, saved: 0, save() { this.saved++; } };
  const audio = Object.assign(new EventEmitter(), { sent: [], setSpeakers(l) { this.sent.push(l); } });
  const routes = [];
  const airplay = { route: null, setRoute(r) { routes.push(r); this.route = r; } };
  const logs = [];
  const sp = new Speakers({ store, audio, airplay, cableGraceMs, log: (m) => logs.push(m) });
  const outputs = (extra = {}) => audio.emit('outputs', { devices: [{ name: 'Speakers', default: true }], cableId: ID, cable: true, usingDefault: true, speakers: [], ...extra });
  return { sp, store, audio, airplay, routes, logs, outputs };
}

test('lists are cleaned: unique, no cable, 4 at most, delay 0 to 500', () => {
  const got = cleanSpeakers([{ name: 'A', delayMs: 900 }, { name: 'a' }, { name: 'CABLE Input' }, { name: 'B', delayMs: -3 }, { name: 'C' }, { name: 'D' }, { name: 'E' }]);
  assert.deepEqual(got.map((g) => [g.name, g.delayMs]), [['A', 500], ['B', 0], ['C', 0], ['D', 0]]);
  assert.equal(validSpeakerList([{ name: 'A', delayMs: 10.5 }]), false);
  assert.equal(validSpeakerList(new Array(5).fill({ name: 'A', delayMs: 0 })), false);
});

test('message: only well formed lists get through', () => {
  const parse = (m) => parseMessage(Buffer.from(JSON.stringify(m)), {});
  assert.deepEqual(parse({ type: 'speakers', list: [{ name: 'A', delayMs: 5 }] }), { type: 'speakers', list: [{ name: 'A', delayMs: 5 }] });
  assert.deepEqual(parse({ type: 'speakers', list: [] }), { type: 'speakers', list: [] });
  assert.equal(parse({ type: 'speakers', list: 'A' }), null);
  assert.equal(parse({ type: 'speakers', list: [{ name: 'A', delayMs: 501 }] }), null);
  assert.equal(parse({ type: 'speakers', list: [{ name: 5, delayMs: 0 }] }), null);
});

test('choosing speakers saves, tells the helper, and sends AirPlay through the cable once the cable is known', () => {
  const r = rig();
  r.sp.set([{ name: 'Speakers', delayMs: 0 }, { name: 'BT', delayMs: 120 }]);
  assert.equal(r.store.saved, 1);
  assert.deepEqual(r.audio.sent.at(-1), r.store.data.speakers);
  assert.deepEqual(r.routes.at(-1), null);   // the cable is not known yet
  r.outputs({ speakers: [{ name: 'Speakers', state: 'playing', detail: '' }, { name: 'BT', state: 'missing', detail: 'Not connected or switched off' }] });
  assert.deepEqual(r.routes.at(-1), { deviceId: ID });
  const info = r.sp.info();
  assert.equal(info.list[1].state, 'missing');
  assert.ok(r.logs.some((l) => /BT: not found/.test(l)));
  r.sp.set([{ name: 'Speakers', delayMs: 0 }, { name: 'BT', delayMs: 120 }]);
  assert.equal(r.store.saved, 1);   // no change, no save
});

test('AirPlay stays on the cable whatever is chosen, so nothing but a lost cable can drop the phone', async () => {
  const r = rig();
  r.outputs();
  assert.deepEqual(r.airplay.route, { deviceId: ID }, 'Live mode with no speakers chosen uses the cable too');
  const before = r.routes.length;
  r.sp.set([{ name: 'A', delayMs: 0 }]);
  r.sp.set([]);
  r.outputs({ devices: [{ name: 'Headphones', default: true }] });
  r.outputs({ cable: false, cableId: '' }); // a blink while the sound devices are reopened
  r.outputs();
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.ok(r.routes.slice(before).every((route) => route?.deviceId === ID), JSON.stringify(r.routes));
  r.outputs({ cable: false, cableId: '' });
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(r.airplay.route, null, 'a cable that stays away sends AirPlay to the Windows default');
});

test('no cable: AirPlay is left on the default route', () => {
  const r = rig({ list: [{ name: 'A', delayMs: 0 }] });
  r.outputs({ cable: false, cableId: '' });
  assert.equal(r.routes.at(-1), null);
});

function presetRig() {
  const r = rig({ list: [{ name: 'BT', delayMs: 0 }] });
  const calls = [];
  const loop = { delayInfo: { on: true, seconds: 2.5 }, timing: { delayed: 40 }, setDelay: (on, s) => calls.push(['delay', on, s]), setTiming: (m, ms) => calls.push(['timing', m, ms]) };
  r.sp.loop = loop;
  r.calls = calls;
  return r;
}

test('speaker presets: save keeps seconds and light offset, shown in info, forgotten on request', () => {
  const r = presetRig();
  assert.equal(r.sp.savePreset('Other'), false);
  assert.equal(r.sp.savePreset('bt'), true);
  assert.deepEqual(r.store.data.speakerPresets, { bt: { seconds: 2.5, delayedMs: 40 } });
  assert.deepEqual(r.sp.info().list[0].preset, { seconds: 2.5, delayedMs: 40 });
  assert.equal(r.sp.forgetPreset('BT'), true);
  assert.equal(r.sp.info().list[0].preset, null);
});

test('speaker presets: a newly first speaker with a preset sets the timing, others do not', () => {
  const r = presetRig();
  r.store.data.speakerPresets = { wired: { seconds: 1, delayedMs: -20 } };
  r.sp.set([{ name: 'Wired', delayMs: 0 }]);
  assert.deepEqual(r.calls, [['delay', true, 1], ['timing', 'delayed', -20]]);
  r.calls.length = 0;
  r.sp.set([{ name: 'Wired', delayMs: 0 }, { name: 'BT', delayMs: 10 }]);
  assert.deepEqual(r.calls, []);
  r.sp.set([{ name: 'BT', delayMs: 10 }]);
  assert.deepEqual(r.calls, []);
});

test('speaker presets: messages and saved junk are cleaned', () => {
  const parse = (m) => parseMessage(Buffer.from(JSON.stringify(m)), {});
  assert.deepEqual(parse({ type: 'speakerPreset', action: 'save', name: 'A' }), { type: 'speakerPreset', action: 'save', name: 'A' });
  assert.equal(parse({ type: 'speakerPreset', action: 'wipe', name: 'A' }), null);
  assert.equal(parse({ type: 'speakerPreset', action: 'save', name: '' }), null);
  assert.deepEqual(cleanPresets({ A: { seconds: 2, delayedMs: 10 }, B: { seconds: 9, delayedMs: 0 }, 'CABLE x': { seconds: 1, delayedMs: 0 }, C: { seconds: 1, delayedMs: 1.5 } }), { a: { seconds: 2, delayedMs: 10 } });
});
