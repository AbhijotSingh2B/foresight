import test from 'node:test';
import assert from 'node:assert/strict';


test('ddpLost: only when the show is sending and the ESP32 is overriding or not receiving', async () => {
  const { ddpLost } = await import('../core/status.js');
  assert.equal(ddpLost({ connected: true, output: true, live: true, override: false }), false);
  assert.equal(ddpLost({ connected: true, output: true, live: true, override: true }), true);
  assert.equal(ddpLost({ connected: true, output: true, live: false, override: false }), true);
  assert.equal(ddpLost({ connected: true, output: false, live: false, override: true }), false);
  assert.equal(ddpLost({ connected: false, output: true, live: false, override: false }), false);
  assert.equal(ddpLost(null), false);
});
