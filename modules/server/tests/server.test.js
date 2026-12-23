import assert from 'node:assert/strict';
import { EventEmitter, once } from 'node:events';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import WebSocket from 'ws';
import { createApp } from '../index.js';
import { LiveHub } from '../live.js';
import { FakeAnalyser, FakeShow, makeLeds, makeLoop } from './fakes.js';

const dir = mkdtempSync(join(tmpdir(), 'show-server-'));
const roots = {};
for (const name of ['web', 'listen', 'show', 'leds']) {
  roots[name] = join(dir, 'modules', name);
  mkdirSync(roots[name], { recursive: true });
}
mkdirSync(join(roots.web, 'tests'));
writeFileSync(join(dir, 'secret.txt'), 'TOP-SECRET');
writeFileSync(join(dir, 'modules', 'secret.js'), 'TOP-SECRET');
writeFileSync(join(roots.web, 'index.html'), '<!doctype html><title>page</title>');
writeFileSync(join(roots.web, 'app.js'), 'export const app = 1;');
writeFileSync(join(roots.web, '.env'), 'TOP-SECRET');
writeFileSync(join(roots.web, 'tests', 'x.js'), 'TOP-SECRET');
writeFileSync(join(roots.listen, 'analyser.js'), 'export const listen = 1;');
writeFileSync(join(roots.web, 'notes.exe'), 'TOP-SECRET');

let makeTrackCalls = 0;
const modules = {
  Analyser: FakeAnalyser,
  Show: FakeShow,
  leds: makeLeds(),
  makeTrack: () => {
    makeTrackCalls++;
    return { samples: new Float32Array(44100).fill(0.5), rate: 44100, duration: 1 };
  },
};

let app;
let base;
let port;
before(async () => {
  app = createApp({ modules, dataDir: join(dir, 'data'), roots, port: 0, findAddress: async () => '127.0.0.2' });
  base = await app.start();
  port = app.port;
});
after(async () => {
  await app.stop();
});

function request(path, { method = 'GET', headers = {}, body, host = '127.0.0.1', hostHeader } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host, port, path, method, headers: { ...(hostHeader && { Host: hostHeader }), ...headers } }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on('error', reject);
    req.end(body);
  });
}

function rawGet(path) {
  return new Promise((resolve) => {
    const socket = net.connect(port, '127.0.0.1', () => socket.write(`GET ${path} HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nConnection: close\r\n\r\n`));
    let data = '';
    socket.on('data', (c) => (data += c));
    socket.on('close', () => resolve(data));
  });
}

function connect({ origin, host = '127.0.0.1', cookie, hostHeader } = {}) {
  const headers = {};
  if (cookie) headers.Cookie = cookie;
  if (hostHeader) headers.Host = hostHeader;
  const ws = new WebSocket(`ws://${host}:${port}/live`, { headers, ...(origin !== undefined && { origin }) });
  ws.messages = [];
  ws.on('message', (data, isBinary) => ws.messages.push(isBinary ? data : JSON.parse(data.toString())));
  return ws;
}

const opened = (ws) => new Promise((resolve, reject) => {
  ws.once('open', () => resolve(ws));
  ws.once('error', reject);
  ws.once('unexpected-response', (req, res) => reject(Object.assign(new Error('rejected'), { status: res.statusCode })));
});
const rejection = (ws) => new Promise((resolve) => {
  ws.once('unexpected-response', (req, res) => resolve(res.statusCode));
  ws.once('open', () => resolve('open'));
  ws.once('error', () => {});
});
const until = async (check, ms = 2000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const value = check();
    if (value) return value;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error('timed out');
};
const json = (ws, type) => ws.messages.find((m) => !Buffer.isBuffer(m) && m.type === type);

test('serves pages with safe headers and correct types', async () => {
  const res = await request('/');
  assert.equal(res.status, 200);
  assert.match(res.headers['content-type'], /^text\/html/);
  assert.equal(res.headers['cache-control'], 'no-store');
  assert.equal(res.headers['x-content-type-options'], 'nosniff');
  assert.match(res.headers['content-security-policy'], /default-src 'none'.*script-src 'self'/);
  assert.match((await request('/app.js')).headers['content-type'], /^text\/javascript/);
  const shared = await request('/listen/analyser.js');
  assert.equal(shared.status, 200);
  assert.equal(shared.body.toString(), 'export const listen = 1;');
  assert.equal((await request('/missing.js')).status, 404);
  assert.equal((await request('/', { method: 'POST' })).status, 405);
});

test('rejects wrong Host headers on http', async () => {
  assert.equal((await request('/', { hostHeader: `evil.example:${port}` })).status, 421);
  assert.equal((await request('/', { hostHeader: '127.0.0.1' })).status, 421);
  assert.equal((await request('/', { hostHeader: `localhost:${port}` })).status, 200);
});

test('blocks path traversal and unlisted files', async () => {
  const attempts = ['/../secret.txt', '/%2e%2e/secret.txt', '/..%2fsecret.txt', '/..%5csecret.txt', '/listen/../../secret.js', '/listen/%2e%2e/%2e%2e/secret.js',
    '/a%00.js', '/.env', '/tests/x.js', '/notes.exe', '/app.js::$DATA', '/C:/Windows/win.ini', '//etc/passwd', '/%c0%ae%c0%ae/secret.txt', '/%zz'];
  for (const path of attempts) {
    const raw = await rawGet(path);
    assert.doesNotMatch(raw, /TOP-SECRET/, path);
    assert.match(raw, /^HTTP\/1\.1 (400|404)/, path);
  }
});

test('demo.wav is a cached 16-bit WAV and supports ranges', async () => {
  const first = await request('/demo.wav');
  assert.equal(first.status, 200);
  assert.equal(first.headers['content-type'], 'audio/wav');
  assert.equal(first.body.subarray(0, 4).toString(), 'RIFF');
  assert.equal(first.body.readUInt16LE(34), 16);
  const range = await request('/demo.wav', { headers: { Range: 'bytes=0-99' } });
  assert.equal(range.status, 206);
  assert.equal(range.body.length, 100);
  assert.equal((await request('/demo.wav', { headers: { Range: 'bytes=999999999-' } })).status, 416);
  assert.equal(makeTrackCalls, 1);
});

test('web socket checks Host and Origin', async () => {
  assert.equal(await rejection(connect({ origin: 'http://evil.example' })), 403);
  assert.equal(await rejection(connect({ origin: `http://127.0.0.1:${port + 1}` })), 403);
  assert.equal(await rejection(connect({ origin: 'null' })), 403);
  assert.equal(await rejection(connect({ origin: `http://evil.example:${port}`, hostHeader: `evil.example:${port}` })), 421);
  const good = await opened(connect({ origin: `http://127.0.0.1:${port}` }));
  await until(() => json(good, 'hello'));
  const hello = json(good, 'hello');
  assert.equal(hello.isPhone, false);
  assert.equal(hello.phone.on, false);
  assert.ok(Array.isArray(hello.themes) && Array.isArray(hello.effects));
  assert.ok(Array.isArray(hello.systems) && hello.auto.kind === 'independent' && Array.isArray(hello.auto.sliders));
  assert.deepEqual(hello.systemSliders, {});
  assert.equal(hello.teachSongs, false);
  assert.equal(hello.defaults.show.theme, 'neon');
  assert.equal(hello.defaults.sensitivity, 0.5);
  assert.match(hello.version, /^\d+\.\d+\.\d+/);
  good.close();
  const local = await opened(connect());
  local.close();
});

test('binary frames and state arrive', async () => {
  const ws = await opened(connect({ origin: `http://127.0.0.1:${port}` }));
  await until(() => json(ws, 'state'));
  const state = json(ws, 'state');
  for (const key of ['bpm', 'moment', 'levels', 'wled', 'sim', 'audio', 'rate', 'phone', 'refining']) assert.ok(key in state, key);
  await until(() => ws.messages.some((m) => Buffer.isBuffer(m) && m[0] === 2));
  ws.close();
});

test('settings messages are validated, applied and broadcast', async () => {
  const ws = await opened(connect());
  ws.send(JSON.stringify({ type: 'set', settings: { brightness: 7 } }));
  ws.send('garbage');
  ws.send(JSON.stringify({ type: 'set', settings: { brightness: 0.25 } }));
  const msg = await until(() => json(ws, 'settings'));
  assert.equal(msg.settings.brightness, 0.25);
  assert.equal(app.store.data.show.brightness, 0.25);
  ws.close();
});

test('an oversize message is not acted on', async () => {
  const ws = await opened(connect());
  const closed = once(ws, 'close');
  ws.send(JSON.stringify({ type: 'set', settings: { brightness: 0.1 }, pad: 'x'.repeat(6000) }));
  await closed;
  assert.notEqual(app.store.data.show.brightness, 0.1);
});

test('a dropped connection releases its pad', async () => {
  const show = () => FakeShow.instances.at(-1);
  const ws = await opened(connect());
  ws.send(JSON.stringify({ type: 'pad', pad: 'strobe', on: true }));
  await until(() => show().padCalls().some((c) => c[0] === 'strobe' && c[1] === true));
  ws.terminate();
  await until(() => show().padCalls().at(-1)?.[1] === false);
});

test('the phone switch works only from the PC page', async () => {
  const calls = [];
  const { loop } = makeLoop();
  const phone = { info: () => ({ on: false }), set: async (on) => calls.push(on) };
  const hub = new LiveHub({ loop, phone, ledTypes: {}, stateEveryMs: 1e6, heartbeatMs: 1e6 });
  const fake = (kind) => {
    const ws = Object.assign(new EventEmitter(), { readyState: 1, bufferedAmount: 0, send() {}, terminate() {}, close() {} });
    hub.attach(ws, { kind, address: '1.2.3.4' });
    return ws;
  };
  fake('lan').emit('message', Buffer.from('{"type":"phone","on":true}'), false);
  assert.deepEqual(calls, []);
  fake('loopback').emit('message', Buffer.from('{"type":"phone","on":true}'), false);
  assert.deepEqual(calls, [true]);
  hub.close();
  loop.stop();
});

test('slow sockets are skipped for binary frames', () => {
  const { loop } = makeLoop();
  const hub = new LiveHub({ loop, phone: { info: () => ({}) }, ledTypes: {}, stateEveryMs: 1e6, heartbeatMs: 1e6, maxBuffered: 100 });
  const sent = [];
  const make = (buffered) => {
    const ws = Object.assign(new EventEmitter(), { readyState: 1, bufferedAmount: buffered, send: (d) => sent.push([buffered, Buffer.isBuffer(d)]), terminate() {} });
    hub.attach(ws, { kind: 'loopback', address: 'x' });
  };
  make(0);
  make(1000);
  sent.length = 0;
  loop.emit('frame', { planned: new Uint8Array(3), simulated: new Uint8Array(3) });
  assert.deepEqual(sent, [[0, true], [0, true]]);
  hub.close();
  loop.stop();
});

test('phone access with a PIN: PIN page, rate limits, cookie, and shutdown', async () => {
  const pc = await opened(connect());
  pc.send(JSON.stringify({ type: 'phonePin', on: true }));
  pc.send(JSON.stringify({ type: 'phone', on: true }));
  const state = await until(() => pc.messages.findLast((m) => !Buffer.isBuffer(m) && m.type === 'state' && m.phone.on));
  const { pin, url } = state.phone;
  assert.match(pin, /^\d{6}$/);
  assert.equal(url, `http://127.0.0.2:${port}`);

  const lan = (path, options = {}) => request(path, { ...options, host: '127.0.0.2' });
  const page = await lan('/');
  assert.equal(page.status, 200);
  assert.match(page.body.toString(), /Enter the PIN/);
  assert.match(page.headers['content-security-policy'], /nonce-/);
  assert.doesNotMatch(page.body.toString(), /\{\{nonce\}\}/);
  for (const path of ['/app.js', '/demo.wav', '/listen/analyser.js']) assert.equal((await lan(path)).status, 401, path);
  assert.equal((await lan('/', { hostHeader: `127.0.0.1:${port}` })).status, 421);
  const anon = connect({ host: '127.0.0.2', origin: `http://127.0.0.2:${port}` });
  assert.equal(await rejection(anon), 401);

  const post = (body, extra = {}) => lan('/pair', { method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json', ...extra } });
  const wrong = pin === '111111' ? '222222' : '111111';
  assert.equal((await post({ pin: wrong }, { Origin: 'http://evil.example' })).status, 403);
  assert.equal((await post({ pin: 'abc' })).status, 400);
  assert.equal((await lan('/pair', { method: 'POST', body: 'x'.repeat(5000) })).status, 413);
  for (let i = 0; i < 5; i++) assert.equal((await post({ pin: wrong })).status, 401);
  assert.equal((await post({ pin })).status, 429);

  pc.send(JSON.stringify({ type: 'phone', on: false }));
  await until(() => pc.messages.findLast((m) => !Buffer.isBuffer(m) && m.type === 'state')?.phone.on === false);
  await assert.rejects(lan('/'));
  pc.messages.length = 0;
  pc.send(JSON.stringify({ type: 'phone', on: true }));
  const second = await until(() => pc.messages.findLast((m) => !Buffer.isBuffer(m) && m.type === 'state' && m.phone.on));
  const paired = await post({ pin: second.phone.pin });
  assert.equal(paired.status, 200);
  const cookie = paired.headers['set-cookie'][0];
  assert.match(cookie, /HttpOnly/);
  assert.match(cookie, /SameSite=Strict/);
  const cookieHeader = { Cookie: cookie.split(';')[0] };
  assert.equal((await lan('/app.js', { headers: cookieHeader })).status, 200);

  const phone = await opened(connect({ host: '127.0.0.2', origin: `http://127.0.0.2:${port}`, cookie: cookieHeader.Cookie }));
  await until(() => json(phone, 'hello'));
  assert.equal(json(phone, 'hello').isPhone, true);
  assert.deepEqual(json(phone, 'hello').phone, { on: true });
  assert.equal(phone_info_has_no_secrets(json(phone, 'hello').phone), true);
  const phoneState = await until(() => json(phone, 'state'));
  assert.equal(phoneState.phone.pin, undefined);
  phone.send(JSON.stringify({ type: 'phone', on: false }));
  await new Promise((r) => setTimeout(r, 150));
  assert.equal(phone.readyState, WebSocket.OPEN);
  assert.equal(second.phone.on, true);

  const phoneClosed = once(phone, 'close');
  pc.send(JSON.stringify({ type: 'phone', on: false }));
  await phoneClosed;
  await assert.rejects(lan('/'));
  pc.close();
});

test('a busy port gives a clear error', async () => {
  const other = createApp({ modules, dataDir: join(dir, 'data2'), roots, port });
  await assert.rejects(other.start(), { code: 'EADDRINUSE' });
});

const phone_info_has_no_secrets = (info) => info.pin === undefined && info.link === undefined && info.url === undefined;

test('phone access by QR code (the default): the link pairs, the plain address and a wrong secret do not', async () => {
  const pc = await opened(connect());
  pc.send(JSON.stringify({ type: 'phonePin', on: false }));
  pc.send(JSON.stringify({ type: 'phone', on: false }));
  await new Promise((r) => setTimeout(r, 100));
  pc.messages.length = 0;
  pc.send(JSON.stringify({ type: 'phone', on: true }));
  const state = await until(() => pc.messages.findLast((m) => !Buffer.isBuffer(m) && m.type === 'state' && m.phone.on && m.phone.link));
  assert.equal(state.phone.pinRequired, false);
  assert.equal(state.phone.pin, undefined, 'no PIN is shown in this way');
  assert.match(state.phone.link, new RegExp(`^http://127\\.0\\.0\\.2:${port}/\\?k=[0-9a-f]{32}$`));
  const lan = (path, options = {}) => request(path, { ...options, host: '127.0.0.2' });

  const plain = await lan('/');
  assert.match(plain.body.toString(), /Scan the QR code/);
  assert.equal((await lan('/app.js')).status, 401);
  const wrong = await lan('/?k=' + '0'.repeat(32));
  assert.equal(wrong.status, 200, 'a wrong secret gets the page that says to scan');
  assert.equal(wrong.headers['set-cookie'], undefined);
  assert.equal((await lan('/pair', { method: 'POST', body: JSON.stringify({ pin: '123456' }), headers: { 'Content-Type': 'application/json' } })).status, 401, 'typing a PIN does nothing in this way');

  const right = await lan(new URL(state.phone.link).pathname + new URL(state.phone.link).search);
  assert.equal(right.status, 302);
  assert.equal(right.headers.location, '/');
  const cookie = right.headers['set-cookie'][0].split(';')[0];
  assert.equal((await lan('/app.js', { headers: { Cookie: cookie } })).status, 200);

  // Switching to a PIN signs the phone out and turns the link off.
  pc.send(JSON.stringify({ type: 'phonePin', on: true }));
  await new Promise((r) => setTimeout(r, 150));
  assert.equal((await lan('/app.js', { headers: { Cookie: cookie } })).status, 401);
  assert.match((await lan('/')).body.toString(), /Enter the PIN/);
  assert.equal((await lan(new URL(state.phone.link).pathname + new URL(state.phone.link).search)).status, 200, 'the old link no longer pairs');
  pc.send(JSON.stringify({ type: 'phonePin', on: false }));
  pc.send(JSON.stringify({ type: 'phone', on: false }));
  await new Promise((r) => setTimeout(r, 150));
  pc.close();
});
