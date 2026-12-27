import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { existsSync, mkdtempSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createApp } from '../index.js';
import { Services } from '../services.js';
import { CoverLookup } from '../../covers/index.js';
import { FakeAnalyser, FakeShow, makeLeds, parse } from './fakes.js';

const row = (list, id) => list.find((r) => r.id === id);

function rig({ airplayStatus = 'ready', on = true, connected = true, output = true } = {}) {
  const calls = [];
  const airplay = { exe: 'x', info: () => ({ on, name: 'Light show', status: on ? airplayStatus : 'off', exe: 'x' }), setOn: (v) => calls.push(['airplay', v]) };
  const audio = { start: () => calls.push(['audio', 'start']), stop: () => calls.push(['audio', 'stop']) };
  const phone = { info: () => ({ on: false, url: 'http://x' }), set: async (v) => calls.push(['phone', v]) };
  const loop = {
    device: {}, state: () => ({ audio: { ok: true, device: 'CABLE' }, wled: { connected, output, live: true, host: '1.2.3.4', fps: 40 }, genre: { on: true } }),
    setOutput: (v) => calls.push(['output', v]), setGenreLookup: (v) => calls.push(['genre', v]), reconnectDdp: () => calls.push(['reconnect']),
  };
  return { services: new Services({ loop, audio, airplay, phone, store: {}, pause: async () => {} }), calls };
}

test('each service reports running, stopped, problem or missing in words', () => {
  const list = rig().services.info();
  assert.equal(row(list, 'airplay').state, 'running');
  assert.equal(row(list, 'audio').detail, 'Hearing CABLE');
  assert.equal(row(list, 'esp32').state, 'running');
  assert.equal(row(list, 'phone').state, 'stopped');
  assert.equal(row(rig({ on: false }).services.info(), 'airplay').state, 'stopped');
  assert.equal(row(rig({ airplayStatus: 'error' }).services.info(), 'airplay').state, 'problem');
  assert.equal(row(rig({ output: false }).services.info(), 'esp32').state, 'stopped');
  assert.equal(row(rig({ connected: false }).services.info(), 'esp32').state, 'problem');
  assert.deepEqual(row(rig({ connected: false }).services.info(), 'esp32').actions, []);
});

test('start, stop and restart do exactly their own service', async () => {
  const r = rig();
  await r.services.act('airplay', 'stop');
  await r.services.act('airplay', 'restart');
  await r.services.act('audio', 'restart');
  await r.services.act('esp32', 'restart');
  await r.services.act('esp32', 'stop');
  await r.services.act('genre', 'stop');
  assert.deepEqual(r.calls, [['airplay', false], ['airplay', false], ['airplay', true], ['audio', 'stop'], ['audio', 'start'], ['reconnect'], ['output', false], ['genre', false]]);
  assert.equal(await r.services.act('genre', 'restart'), false, 'genre has no restart');
  assert.equal(await r.services.act('nope', 'start'), false);
});

test('a stopped audio helper says so, and a second press while busy is ignored', async () => {
  const r = rig();
  await r.services.act('audio', 'stop');
  assert.equal(row(r.services.info(), 'audio').state, 'stopped');
  const slow = new Services({ ...r.services, loop: r.services.loop, audio: r.services.audio, airplay: r.services.airplay, phone: r.services.phone, store: {}, pause: () => new Promise((res) => setTimeout(res, 30)) });
  const first = slow.act('airplay', 'restart');
  assert.equal(await slow.act('airplay', 'stop'), false);
  await first;
});

test('messages: only known services and verbs', () => {
  assert.deepEqual(parse({ type: 'service', id: 'airplay', action: 'restart' }), { type: 'service', id: 'airplay', action: 'restart' });
  assert.equal(parse({ type: 'service', id: 'rm', action: 'start' }), null);
  assert.equal(parse({ type: 'service', id: 'audio', action: 'kill' }), null);
});

const python = join(homedir(), '.venvs', 'wled-lightshow', 'Scripts', 'python.exe');
test('Foresight script reads the real server over its web socket', { skip: !existsSync(python) }, async () => {
  const app = createApp({ modules: { Analyser: FakeAnalyser, Show: FakeShow, leds: makeLeds(), CoverLookup }, dataDir: mkdtempSync(join(tmpdir(), 'services-')), port: 0, findAddress: async () => '127.0.0.2' });
  await app.start();
  try {
    const out = await new Promise((resolve, reject) => execFile(python, [join(import.meta.dirname, '..', '..', '..', 'launcher', 'controller.py'), '--once', '--port', String(app.port)], { timeout: 15_000 }, (err, stdout) => (err ? reject(err) : resolve(stdout))));
    const list = JSON.parse(out);
    assert.ok(Array.isArray(list));
    assert.ok(list.some((s) => s.id === 'genre' && s.actions.includes('stop')));
    assert.equal(list.find((s) => s.id === 'covers')?.detail, 'From iTunes (Apple)');
  } finally {
    await app.stop();
  }
});

test('sharper covers: named by source; Stop means the player covers, Start goes back to the last online one', async () => {
  const covers = { source: 'coverart' };
  const store = { data: {}, save() {} };
  const { services } = rig();
  Object.assign(services, { covers, store });
  assert.deepEqual([row(services.info(), 'covers').state, row(services.info(), 'covers').detail], ['running', 'From the Cover Art Archive']);
  store.data.coverOnline = 'coverart';
  await services.act('covers', 'stop');
  assert.deepEqual([covers.source, store.data.coverSource, row(services.info(), 'covers').state], ['player', 'player', 'stopped']);
  await services.act('covers', 'start');
  assert.equal(covers.source, 'coverart');
  assert.deepEqual(parse({ type: 'service', id: 'covers', action: 'stop' }), { type: 'service', id: 'covers', action: 'stop' });
});
