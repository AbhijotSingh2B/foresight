import { MAX_LEDS } from '../settings.js';
import { dimToFit, effectiveLimit } from '../power.js';
import { cleanPreviewStrip, previewCount, previewMilliamps } from '../preview-strip.js';

const PLANNED_TYPE = 'ws2812b';
const DEFAULT_POWER = { brightness: 255, maxMilliamps: 850, milliampsPerLed: 55 };

/** The way out: which strip the frame is for, the power limit, and the bytes for the ESP32 and the simulated strip. */
export class LightOutput {
  constructor({ leds, store, device, guard }) {
    Object.assign(this, { leds, store, device, guard });
    this.simOverride = null;
    this.simResult = null;
    this.simulator = null;
    this.simKey = '';
    this.meter = null;
    this.dimmed = 1;
    this.deviceDdp = new leds.DdpEncoder();
    this.simDdp = new leds.DdpEncoder();
  }

  /** The strip in use now: { count, typeId, connected, status }. */
  target() {
    const { data } = this.store;
    const status = this.device?.status;
    let { count, typeId } = data;
    // No ESP32: the preview strip chosen in the page. With one: its own count, so we never send more LEDs than it has.
    if (!status?.connected) count = previewCount(cleanPreviewStrip(data.previewStrip));
    if (status?.connected) {
      if (Number.isInteger(status.count) && status.count >= 1 && status.count <= MAX_LEDS) count = status.count;
      if (this.leds.LED_TYPES[status.typeId]) typeId = status.typeId;
      if (count !== data.count || typeId !== data.typeId) {
        Object.assign(data, { count, typeId });
        this.store.save();
      }
    }
    if (!this.leds.LED_TYPES[typeId]) typeId = PLANNED_TYPE;
    return { count, typeId, connected: Boolean(status?.connected), status };
  }

  /** Sends one frame (already on the real LEDs) to the strip and returns what the page draws: { planned, simulated }. */
  send(fullFrame, target) {
    const { LED_TYPES, encode, Simulator } = this.leds;
    const { count } = target;
    const simType = this.simOverride ?? target.typeId;
    const power = this.#power(target);
    const frame = this.#fitPower(fullFrame, target, power);
    const planned = encode(frame, PLANNED_TYPE);
    const sending = this.store.data.output && target.connected;
    const following = simType === target.typeId;
    let realPackets = null;
    if (sending || following) {
      const bytes = encode(frame, target.typeId, { whiteAndRgb: false });
      realPackets = this.deviceDdp.packets(bytes, LED_TYPES[target.typeId].channels);
    }
    const simPackets = following ? realPackets : this.simDdp.packets(encode(frame, simType, { whiteAndRgb: false }), LED_TYPES[simType].channels);

    const key = `${count}|${simType}|${power.brightness}|${power.maxMilliamps}|${power.milliampsPerLed}`;
    if (key !== this.simKey) {
      this.simKey = key;
      this.simulator = new Simulator({ count, typeId: simType, ...power });
    }
    this.simResult = this.simulator.receive(simPackets);
    if (sending) this.guard('wled', () => this.device.send(realPackets));
    return { planned, simulated: withWhite(this.simResult) };
  }

  /** The simulated strip, for the page. */
  simInfo(target) {
    return {
      typeId: this.simOverride ?? target.typeId,
      following: this.simOverride === null,
      milliamps: this.simResult?.milliamps ?? 0,
      limited: 1 - (1 - (this.simResult?.limited ?? 0)) * this.dimmed,
      fps: this.simResult?.fps ?? 0,
      count: target.count,
    };
  }

  /** Our own limit and the strip's, in mA, for the page. */
  powerInfo(target) {
    return { limit: this.store.data.powerLimit, device: target.connected ? target.status.maxMilliamps ?? 0 : DEFAULT_POWER.maxMilliamps };
  }

  #power(target) {
    const power = target.connected ? { ...DEFAULT_POWER, ...pickPower(target.status) } : { ...DEFAULT_POWER, maxMilliamps: previewMilliamps(target.count, DEFAULT_POWER.maxMilliamps) };
    power.maxMilliamps = effectiveLimit(this.store.data.powerLimit, power.maxMilliamps);
    return power;
  }

  // Dims a frame that would draw too much, so Planned, the strip and the ESP32 all show the same colours.
  #fitPower(frame, { count, typeId }, power) {
    const { LED_TYPES, encode, Simulator, DdpEncoder } = this.leds;
    const key = `${count}|${typeId}|${power.brightness}|${power.milliampsPerLed}`;
    if (this.meter?.key !== key) {
      this.meter = { key, ddp: new DdpEncoder(), strip: new Simulator({ count, typeId, brightness: power.brightness, maxMilliamps: 0, milliampsPerLed: power.milliampsPerLed }) };
    }
    const bytes = encode(frame, typeId, { whiteAndRgb: false });
    const { milliamps } = this.meter.strip.receive(this.meter.ddp.packets(bytes, LED_TYPES[typeId].channels));
    this.dimmed = dimToFit(milliamps, power.maxMilliamps, count);
    if (this.dimmed === 1) return frame;
    return { ...frame, rgb: frame.rgb.map((v) => v * this.dimmed), strobe: frame.strobe * this.dimmed };
  }
}

/** Folds the white LED into RGB for display, as WLED's own live view does. */
export function withWhite({ rgb, white }) {
  if (!white?.length) return rgb;
  const out = new Uint8Array(rgb.length);
  for (let i = 0; i < white.length; i++) {
    for (let c = 0; c < 3; c++) out[i * 3 + c] = Math.min(255, rgb[i * 3 + c] + white[i]);
  }
  return out;
}

function pickPower(status) {
  const out = {};
  for (const key of Object.keys(DEFAULT_POWER)) if (Number.isFinite(status?.[key])) out[key] = status[key];
  return out;
}
