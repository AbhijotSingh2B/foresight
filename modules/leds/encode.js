import { LED_TYPES } from './types.js';

// Below this many 8-bit steps the nearest-integer rounding can erase a colour or tilt its hue.
const DIM_LIMIT = 8;
const DIRECTION_WEIGHT = 4;

function toBytes(values, out, at, count) {
  let peak = 0;
  for (let i = 0; i < count; i++) {
    values[i] *= 255;
    if (values[i] > peak) peak = values[i];
  }
  if (peak >= DIM_LIMIT || peak === 0) {
    for (let i = 0; i < count; i++) out[at + i] = Math.round(values[i]);
    return;
  }
  let best = 0;
  let bestCost = Infinity;
  const norm = Math.hypot(...values.slice(0, count));
  for (let mask = 0; mask < 1 << count; mask++) {
    let dist = 0;
    let dot = 0;
    let len = 0;
    for (let i = 0; i < count; i++) {
      const q = Math.floor(values[i]) + ((mask >> i) & 1);
      dist += (q - values[i]) ** 2;
      dot += q * values[i];
      len += q * q;
    }
    const cosine = len === 0 ? 0 : dot / (Math.sqrt(len) * norm);
    const cost = dist + DIRECTION_WEIGHT * norm * norm * (1 - cosine);
    if (cost < bestCost) {
      bestCost = cost;
      best = mask;
    }
  }
  for (let i = 0; i < count; i++) out[at + i] = Math.floor(values[i]) + ((best >> i) & 1);
}

export function encode(frame, typeId, { whiteAndRgb = false } = {}) {
  const type = LED_TYPES[typeId];
  if (!type) throw new Error(`Unknown LED type ${typeId}`);
  const count = frame.rgb.length / 3;
  const out = new Uint8Array(count * type.channels);
  const values = [0, 0, 0, 0];
  for (let i = 0; i < count; i++) {
    const r = Math.min(1, Math.max(0, frame.rgb[i * 3]));
    const g = Math.min(1, Math.max(0, frame.rgb[i * 3 + 1]));
    const b = Math.min(1, Math.max(0, frame.rgb[i * 3 + 2]));
    if (type.channels === 3) {
      values[0] = r;
      values[1] = g;
      values[2] = b;
      toBytes(values, out, i * 3, 3);
      continue;
    }
    const strobe = frame.strobe > 0 ? Math.min(1, frame.strobe) : 0;
    const common = Math.min(r, g, b);
    // With whiteAndRgb the strobe share keeps its RGB light on top of the white LED.
    const taken = whiteAndRgb ? common * (1 - strobe) : common;
    values[0] = r - taken;
    values[1] = g - taken;
    values[2] = b - taken;
    values[3] = Math.max(common, strobe);
    toBytes(values, out, i * 4, 4);
  }
  return out;
}
