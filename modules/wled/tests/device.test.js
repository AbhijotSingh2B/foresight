import test from 'node:test';
import assert from 'node:assert/strict';
import dgram from 'node:dgram';
import { WledDevice } from '../index.js';
import { FakeWled, waitFor } from './fake-wled.js';

const FAST = { pollMs: 40, timeoutMs: 1000, scanTimeoutMs: 800, scanFirstDelayMs: 100, scanMaxDelayMs: 400 };
// For scans that must find the device: the fake shares this process with 254 probes, which can delay its answer.
const SCAN = { ...FAST, timeoutMs: 3000, scanTimeoutMs: 3000 };

function openHandles() {
  const kinds = process.getActiveResourcesInfo();
  return ['Timeout', 'UDPWrap', 'TCPSocketWrap'].map((kind) => kinds.filter((k) => k === kind).length);
}

test('connect reads status from info, state and cfg', async () => {
  const fake = await new FakeWled().start();
  const device = new WledDevice({ host: '127.0.0.1', httpPort: fake.port, ...FAST });
  const status = await device.connect();
  await device.close();
  await fake.stop();
  assert.deepEqual(
    { ...status, signal: undefined },
    { connected: true, host: '127.0.0.1', name: 'Fake', version: '16.0.1', count: 30, typeId: 'sk6812rgbw', brightness: 128,
      maxMilliamps: 850, milliampsPerLed: 55, live: false, override: false, fps: 42, signal: undefined, milliamps: 123, mac: 'a1b2c3d4e5f6' },
  );
  assert.equal(status.signal, 77);
});

test('going offline and coming back are both detected', async () => {
  const fake = await new FakeWled().start();
  const { port } = fake;
  const device = new WledDevice({ host: '127.0.0.1', httpPort: port, ...FAST });
  const seen = [];
  device.on('status', (status) => seen.push(status.connected));
  await device.connect();
  await fake.stop();
  await waitFor(() => device.status.connected === false);
  const again = await new FakeWled().start(port);
  await waitFor(() => device.status.connected === true);
  assert.deepEqual([...new Set(seen)], [true, false]);
  assert.ok(seen.at(-1));
  await device.close();
  await again.stop();
});

test('a dead saved host triggers a scan that finds the device by MAC', async () => {
  const fake = await new FakeWled().start();
  const device = new WledDevice({ host: '127.0.0.77', mac: 'A1:B2:C3:D4:E5:F6', httpPort: fake.port, ...SCAN });
  const status = await device.connect();
  await device.close();
  await fake.stop();
  assert.equal(status.connected, true);
  assert.equal(status.host, '127.0.0.1');
});

test('a device with another MAC is not adopted', async () => {
  const fake = await new FakeWled({ mac: 'aaaaaaaaaaaa' }).start();
  const device = new WledDevice({ host: '127.0.0.77', mac: 'a1b2c3d4e5f6', httpPort: fake.port, ...FAST });
  const status = await device.connect();
  await device.close();
  await fake.stop();
  assert.equal(status.connected, false);
});

test('without a known MAC the scan takes any WLED', async () => {
  const fake = await new FakeWled({ mac: 'aaaaaaaaaaaa' }).start();
  const device = new WledDevice({ host: '127.0.0.77', httpPort: fake.port, ...SCAN });
  const status = await device.connect();
  await device.close();
  await fake.stop();
  assert.equal(status.host, '127.0.0.1');
});

test('scans back off while the device stays missing', async () => {
  const quiet = await new FakeWled().start();
  const { port } = quiet;
  await quiet.stop();
  const device = new WledDevice({ host: '127.0.0.77', httpPort: port, ...FAST });
  let scans = 0;
  const realFetch = globalThis.fetch;
  globalThis.fetch = (url, ...rest) => {
    if (String(url).startsWith('http://127.0.0.1:') && String(url).endsWith(`:${port}/json/info`)) scans += 1;
    return realFetch(url, ...rest);
  };
  try {
    await device.connect();
    await new Promise((resolve) => setTimeout(resolve, 800));
  } finally {
    globalThis.fetch = realFetch;
    await device.close();
  }
  // first scan at connect, then at +100 ms, +200 ms, +400 ms, +400 ms... not one per 40 ms poll
  assert.ok(scans >= 2 && scans <= 6, `scans: ${scans}`);
});

test('polls never overlap', async () => {
  const fake = await new FakeWled({ delayMs: 120 }).start();
  const device = new WledDevice({ host: '127.0.0.1', httpPort: fake.port, ...FAST, pollMs: 10, timeoutMs: 1000 });
  await device.connect();
  await new Promise((resolve) => setTimeout(resolve, 500));
  await device.close();
  await fake.stop();
  // info and state are read together, so two requests in flight is one poll
  assert.ok(fake.maxInFlight <= 3, `in flight: ${fake.maxInFlight}`);
  assert.ok(fake.requests.length >= 3, `requests: ${fake.requests.length}`);
});

test('a hung device does not hold a poll past the timeout', async () => {
  const fake = await new FakeWled({ delayMs: 5000 }).start();
  const device = new WledDevice({ host: '127.0.0.1', httpPort: fake.port, ...FAST, timeoutMs: 100 });
  const started = Date.now();
  const status = await device.connect();
  await device.close();
  await fake.stop();
  assert.equal(status.connected, false);
  assert.ok(Date.now() - started < 4000);
});

test('send delivers DDP packets by UDP and never throws', async () => {
  const fake = await new FakeWled().start();
  const receiver = dgram.createSocket('udp4');
  const received = [];
  receiver.on('message', (message) => received.push(message));
  await new Promise((resolve) => receiver.bind(0, '127.0.0.1', resolve));
  const device = new WledDevice({ host: '127.0.0.1', httpPort: fake.port, ddpPort: receiver.address().port, ...FAST });
  assert.doesNotThrow(() => device.send([Uint8Array.of(1, 2, 3)]));
  await device.connect();
  assert.doesNotThrow(() => device.send(null));
  assert.doesNotThrow(() => device.send([null, 'x']));
  await waitFor(() => {
    device.send([Uint8Array.of(0x41, 1, 0x0b, 1, 0, 0, 0, 0, 0, 3, 9, 8, 7)]);
    return received.length > 0;
  });
  assert.deepEqual([...received[0].subarray(10)], [9, 8, 7]);
  await device.close();
  assert.doesNotThrow(() => device.send([Uint8Array.of(1)]));
  receiver.close();
  await fake.stop();
});

test('watchPixels delivers live pixels, ignores JSON, reconnects after a drop, and stops', async () => {
  const fake = await new FakeWled().start();
  const device = new WledDevice({ host: '127.0.0.1', httpPort: fake.port, ...FAST });
  await device.connect();
  const frames = [];
  device.watchPixels((rgb) => frames.push(rgb.slice()));
  await waitFor(() => frames.length >= 1);
  assert.equal(frames[0].length, 90);
  assert.deepEqual([...frames[0].subarray(0, 3)], [40, 0, 0]);
  fake.dropWebSockets();
  const before = frames.length;
  await waitFor(() => frames.length > before, 6000);
  device.stopWatching();
  await waitFor(() => fake.wsMessages.includes('{"lv":false}'));
  const after = frames.length;
  await new Promise((resolve) => setTimeout(resolve, 1100));
  assert.equal(frames.length, after);
  await device.close();
  await fake.stop();
});

test('close leaves no timers, sockets or UDP handles running', async () => {
  const baseline = openHandles();
  const fake = await new FakeWled().start();
  const device = new WledDevice({ host: '127.0.0.1', httpPort: fake.port, ddpPort: 9, ...FAST });
  await device.connect();
  device.send([Uint8Array.of(1)]);
  device.watchPixels(() => {});
  await waitFor(() => fake.wsMessages.length > 0);
  await device.close();
  await fake.stop();
  await new Promise((resolve) => setTimeout(resolve, 100));
  openHandles().forEach((count, i) => assert.ok(count <= baseline[i], `handle kind ${i}: ${count} > ${baseline[i]}`));
});

test('releaseOverride posts lor 0 to the state, and does nothing while offline', async () => {
  const fake = await new FakeWled().start();
  const device = new WledDevice({ host: '127.0.0.1', httpPort: fake.port, ...FAST });
  assert.equal(await device.releaseOverride(), false);
  await device.connect();
  const before = fake.requests.length;
  const ok = await device.releaseOverride();
  const posted = fake.requests.slice(before).some((r) => r.startsWith('POST /json/state'));
  await device.close();
  await fake.stop();
  assert.equal(ok, true);
  assert.equal(posted, true);
});

test('readSegments reads WLED segments with GET only and maps them', async () => {
  const fake = await new FakeWled({ seg: [{ id: 0, start: 0, stop: 10, n: 'Left' }, { id: 1, start: 10, stop: 30, rev: true }] }).start();
  const device = new WledDevice({ host: '127.0.0.1', httpPort: fake.port, ...FAST });
  await device.connect();
  fake.requests.length = 0;
  const got = await device.readSegments();
  await device.close();
  await fake.stop();
  assert.equal(got.source, 'segments');
  assert.deepEqual(got.list.map((s) => [s.name, s.start, s.length, s.reverse]), [['Left', 0, 10, false], ['', 10, 20, true]]);
  assert.ok(fake.requests.every((r) => r.startsWith('GET ')), fake.requests.join());
});

test('readSegments fails clearly when the device is not connected', async () => {
  const device = new WledDevice({ host: '127.0.0.1', httpPort: 1, ...FAST });
  await assert.rejects(device.readSegments(), /not connected/);
  await device.close();
});

// Two WLEDs on one port: A answers slowly, so its answer is still on the way when the owner picks B.
async function pair() {
  const a = await new FakeWled({ name: 'A' }).start();
  const b = await new FakeWled({ mac: 'bbbbbbbbbbbb', count: 60 }).start(a.port, '127.0.0.2');
  b.options.delayMs = 500;
  return { a, b, stop: () => Promise.all([a.stop(), b.stop()]) };
}

async function staysOnB(device) {
  const status = await device.retarget('127.0.0.2');
  await new Promise((resolve) => setTimeout(resolve, 2500)); // past every late answer from A
  assert.deepEqual([status.host, status.mac], ['127.0.0.2', 'bbbbbbbbbbbb']);
  assert.deepEqual([device.status.host, device.status.mac, device.status.connected], ['127.0.0.2', 'bbbbbbbbbbbb', true]);
}

test('a poll in flight during retarget does not bring the old device back', async () => {
  const { a, stop } = await pair();
  const device = new WledDevice({ host: '127.0.0.1', httpPort: a.port, ...SCAN });
  try {
    await device.connect();
    a.options.delayMs = 300;
    await waitFor(() => a.inFlight > 0);
    await staysOnB(device);
  } finally {
    await device.close();
    await stop();
  }
});

test('a scan in flight during retarget does not bring the old device back', async () => {
  const { a, stop } = await pair();
  a.options.delayMs = 300;
  const device = new WledDevice({ host: '127.0.0.77', mac: 'a1b2c3d4e5f6', httpPort: a.port, ...SCAN });
  try {
    const connecting = device.connect();
    await waitFor(() => a.inFlight > 0);
    await staysOnB(device);
    await connecting;
    assert.equal(device.status.host, '127.0.0.2');
  } finally {
    await device.close();
    await stop();
  }
});
