import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { test } from 'node:test';
import { Speakers, cleanSpeakers, validSpeakerList } from '../speakers.js';
import { parseMessage } from '../messages.js';

const ID = '{0.0.0.00000000}.{42efeb85-679f-4fae-9312-8c448dd55975}';

function rig({ list = [], delayOn = false } = {}) {
  const store = { data: { speakers: list }, saved: 0, save() { this.saved++; } };
  const audio = Object.assign(new EventEmitter(), { sent: [], setSpeakers(l) { this.sent.push(l); } });
  const routes = [];
  const airplay = { route: null, setRoute(r) { routes.push(r); this.route = r; } };
  const loop = Object.assign(new EventEmitter(), { delayInfo: { on: delayOn } });
  const logs = [];
  const sp = new Speakers({ store, audio, airplay, loop, log: (m) => logs.push(m) });
  const outputs = (extra = {}) => audio.emit('outputs', { devices: [{ name: 'Speakers', default: true }], cableId: ID, cable: true, usingDefault: true, speakers: [], ...extra });
  return { sp, store, audio, airplay, routes, loop, logs, outputs };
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

test('clearing the list goes back to the default route; Delayed mode alone also uses the cable', () => {
  const r = rig({ list: [{ name: 'A', delayMs: 0 }] });
  r.outputs();
  assert.deepEqual(r.routes.at(-1), { deviceId: ID });
  r.sp.set([]);
  assert.equal(r.routes.at(-1), null);
  r.loop.delayInfo.on = true;
  r.loop.emit('delay', { on: true });
  assert.deepEqual(r.routes.at(-1), { deviceId: ID });
});

test('no cable: AirPlay is left on the default route', () => {
  const r = rig({ list: [{ name: 'A', delayMs: 0 }] });
  r.outputs({ cable: false, cableId: '' });
  assert.equal(r.routes.at(-1), null);
});
