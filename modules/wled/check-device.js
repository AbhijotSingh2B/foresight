// Manual check against the real ESP32: node modules/wled/check-device.js [host] [mac]
// Only GET requests, the live-view message and steady dim DDP frames (every channel <= 40) are sent.
import { DdpEncoder, Simulator } from '../leds/index.js';
import { WledDevice } from './index.js';

const host = process.argv[2] ?? '192.168.1.50';
const mac = process.argv[3] ?? 'a1b2c3d4e5f6';
const MAX_CHANNEL = 40;
const HOLD_MS = 3500;
const FRAME_MS = 50;

const cases = [
  ['red 40', () => [40, 0, 0]],
  ['green 40', () => [0, 40, 0]],
  ['blue 40', () => [0, 0, 40]],
  ['grey 20', () => [20, 20, 20]],
  ['white 40', () => [40, 40, 40]],
  ['mixed', () => [40, 25, 10]],
  ['very dim', () => [3, 2, 1]],
  ['ramp', (i, count) => [Math.round((i * MAX_CHANNEL) / (count - 1)), Math.round(((count - 1 - i) * MAX_CHANNEL) / (count - 1)), 8]],
];

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const device = new WledDevice({ host, mac });
const status = await device.connect();
if (!status.connected) {
  console.log('Device not reachable.');
  await device.close();
  process.exit(1);
}
console.log('Device:', JSON.stringify(status));

const simulator = new Simulator({
  count: status.count, typeId: status.typeId, brightness: status.brightness,
  maxMilliamps: status.maxMilliamps, milliampsPerLed: status.milliampsPerLed,
});
const encoder = new DdpEncoder();
const channels = status.typeId === 'sk6812rgbw' ? 4 : 3;

let latestLive = null;
device.watchPixels((rgb) => { latestLive = rgb.slice(); });

const rows = [];
for (const [label, colourAt] of cases) {
  const bytes = new Uint8Array(status.count * channels);
  for (let i = 0; i < status.count; i++) bytes.set(colourAt(i, status.count).slice(0, 3), i * channels);
  if (bytes.some((value) => value > MAX_CHANNEL)) throw new Error(`${label} exceeds the safe channel value`);
  const packets = encoder.packets(bytes, channels);
  const expected = simulator.receive(packets);
  const until = Date.now() + HOLD_MS;
  while (Date.now() < until) {
    device.send(packets);
    await sleep(FRAME_MS);
  }
  const info = await (await fetch(`http://${host}/json/info`)).json();
  let worst = 0;
  if (latestLive) {
    for (let i = 0; i < status.count; i++) {
      for (let c = 0; c < 3; c++) worst = Math.max(worst, Math.abs(latestLive[i * 3 + c] - bytes[i * channels + c]));
    }
  }
  rows.push({
    case: label, live: info.live, simulatorMa: expected.milliamps, deviceMa: info.leds.pwr,
    difference: info.leds.pwr - expected.milliamps, liveVsSentMaxDiff: latestLive ? worst : 'no live data',
  });
}
device.stopWatching();
await device.close();
console.table(rows);
