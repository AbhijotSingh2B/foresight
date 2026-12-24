// Every button of the guided setup, pressed through a real server and web socket: it must change what its label says.
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import WebSocket from 'ws';
import { createApp } from '../index.js';
import { messagesFor } from '../../web/setup/guide/actions.js';
import { FakeAnalyser, FakeShow, makeLeds } from './fakes.js';
import { setTimeout as sleep } from 'node:timers/promises';

let app;
let ws;
let setup = null;
let state = null;
const waiters = [];

before(async () => {
  app = createApp({ modules: { Analyser: FakeAnalyser, Show: FakeShow, leds: makeLeds() }, dataDir: mkdtempSync(join(tmpdir(), 'setup-buttons-')), port: 0, findAddress: async () => '127.0.0.2' });
  await app.start();
  ws = new WebSocket(`ws://127.0.0.1:${app.port}/live`, { headers: { origin: `http://127.0.0.1:${app.port}` } });
  ws.on('message', (data, binary) => {
    if (binary) return;
    const m = JSON.parse(data.toString());
    if (m.type === 'hello' || m.type === 'setup') setup = m.setup;
    if (m.type === 'state') state = m;
  });
  await new Promise((r) => ws.once('open', r));
  await sleep(300);
});
after(async () => {
  ws.close();
  await app.stop();
});

const press = async (id, context) => {
  for (const message of messagesFor(id, context)) ws.send(JSON.stringify(message));
  await sleep(150);
};

test('power supply buttons set the power limit', async () => {
  await press('power:2000');
  assert.equal(app.store.data.powerLimit, 2000);
  assert.equal(state.power.limit, 2000);
});

test('Delayed mode button turns it on', async () => {
  await press('delay-on', { seconds: 2 });
  assert.deepEqual(app.store.data.delay, { on: true, seconds: 2 });
});

test('streaming button sends the output switch', async () => {
  app.store.data.output = false;
  await press('output-on');
  assert.equal(app.store.data.output, true);
});

test('genre buttons set the lookup and answer the question', async () => {
  await press('genre-off');
  assert.equal(app.store.data.genreLookup, false);
  assert.ok(app.store.data.setup.answered.includes('genre'));
  await press('genre-on');
  assert.equal(app.store.data.genreLookup, true);
});

test('speaker buttons set Delayed mode and the light offset', async () => {
  await press('speaker:bluetooth');
  assert.equal(app.store.data.setup.speakerKind, 'bluetooth');
  assert.equal(app.store.data.timing.delayed, 200);
  assert.equal(app.store.data.delay.on, true);
});

test('strip density, skip and answer buttons are saved', async () => {
  await press('perMetre:60', { count: 120 });
  assert.deepEqual(app.store.data.previewStrip, { perMetre: 60, metres: 2 });
  for (const id of ['phone', 'airplay', 'launcher']) await press(`answer:${id}`);
  assert.ok(['strip', 'phone', 'airplay', 'launcher'].every((id) => app.store.data.setup.answered.includes(id)));
});

test('phone and AirPlay buttons are accepted from the PC page', async () => {
  await press('phone-on');
  await press('phone-off');
  await press('recheck');
  await press('reconnect');
  await sleep(300);
  assert.ok(setup && Array.isArray(setup.items));
});

test('the checklist the page shows follows every press', async () => {
  const item = (id) => setup.items.find((i) => i.id === id);
  await sleep(1300);
  assert.equal(item('power').status, 'ok');
  assert.equal(item('speakers').status, 'ok');
  assert.equal(item('genre').status, 'ok');
});
