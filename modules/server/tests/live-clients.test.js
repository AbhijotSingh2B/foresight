import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LiveHub } from '../live.js';
import { makeLoop } from './fakes.js';

const fakeSocket = () => ({ readyState: 1, on() {}, send() {}, ping() {}, terminate() {}, close(code) { this.closed = code; } });

test('phones cannot fill the places kept for this PC', () => {
  const ctx = makeLoop();
  const hub = new LiveHub({ loop: ctx.loop, phone: { info: () => ({}) }, ledTypes: {}, maxClients: 3, maxRemoteClients: 2 });
  const join = (kind) => hub.attach(fakeSocket(), { kind, address: kind });
  try {
    const phones = [join('lan'), join('lan'), join('lan')];
    assert.deepEqual(phones.map(Boolean), [true, true, false]);
    const pc = [join('loopback'), join('loopback'), join('loopback'), join('loopback')];
    assert.deepEqual(pc.map(Boolean), [true, true, true, false]);
  } finally {
    hub.close();
    ctx.loop.stop();
  }
});
