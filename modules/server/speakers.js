import { EventEmitter } from 'node:events';

export const MAX_SPEAKERS = 4;
export const MAX_SPEAKER_MS = 500;
const CABLE_GRACE_MS = 8000; // how long the cable may be away (devices being reopened) before AirPlay leaves it

/** Up to 4 unique speaker names (never a cable), delay a whole number of ms from 0 to 500. */
export function cleanSpeakers(list) {
  const result = [];
  if (!Array.isArray(list)) return result;
  for (const item of list) {
    const name = typeof item?.name === 'string' ? item.name.trim().slice(0, 200) : '';
    if (!name || /cable/i.test(name) || result.some((r) => r.name.toLowerCase() === name.toLowerCase())) continue;
    const ms = Number.isFinite(item.delayMs) ? Math.round(Math.min(MAX_SPEAKER_MS, Math.max(0, item.delayMs))) : 0;
    result.push({ name, delayMs: ms });
    if (result.length >= MAX_SPEAKERS) break;
  }
  return result;
}

/** True when the list is well formed as sent by the page (so messages.js can refuse junk instead of fixing it). */
export function validSpeakerList(list) {
  return Array.isArray(list) && list.length <= MAX_SPEAKERS && list.every((item) => item && typeof item.name === 'string'
    && item.name.trim().length > 0 && item.name.length <= 200 && Number.isInteger(item.delayMs) && item.delayMs >= 0 && item.delayMs <= MAX_SPEAKER_MS);
}

const WORDS = { playing: 'playing', missing: 'not found', error: 'problem', waiting: 'waiting' };

/**
 * Which speakers the PC plays to, and where the AirPlay sound has to go for that to work.
 * Phone -> AirPlay -> UxPlay -> CABLE Input -> helper -> the chosen speakers, or the Windows default ones.
 * A change of route restarts UxPlay, which drops the phone, so it uses the cable in Live mode too: switching
 * Live/Delayed, speakers or the Windows output then only changes what the helper does.
 */
export class Speakers extends EventEmitter {
  constructor({ store, audio = null, airplay = null, log = () => {}, cableGraceMs = CABLE_GRACE_MS }) {
    super();
    Object.assign(this, { store, audio, airplay, log, cableGraceMs });
    this.outputs = { devices: [], cableId: '', cable: false, usingDefault: true, speakers: [] };
    this.lastStates = '';
    this.cableLost = null;
    audio?.on?.('outputs', (outputs) => {
      this.outputs = outputs;
      this.#logStates();
      this.#route();
      this.emit('change');
    });
  }

  get list() {
    return this.store.data.speakers;
  }

  /** Call once the audio helper may be started. */
  start() {
    this.audio?.setSpeakers?.(this.list);
    this.#route();
  }

  set(list) {
    const next = cleanSpeakers(list);
    if (JSON.stringify(next) === JSON.stringify(this.list)) return;
    this.store.data.speakers = next;
    this.store.save();
    this.audio?.setSpeakers?.(next);
    this.log(next.length ? `Speakers: ${next.map((s) => `${s.name}${s.delayMs ? ` +${s.delayMs} ms` : ''}`).join(', ')}` : 'Speakers: Windows default');
    this.#route();
    this.emit('change');
  }

  info() {
    const { devices, cableId, cable, usingDefault, speakers } = this.outputs;
    const stateOf = new Map(speakers.map((s) => [s.name.toLowerCase(), s]));
    return {
      list: this.list.map((item) => {
        const known = stateOf.get(item.name.toLowerCase());
        return { ...item, state: known?.state ?? 'waiting', detail: known?.detail ?? '' };
      }),
      devices,
      cable: cable && cableId !== '',
      usingDefault,
      airplayRoute: this.airplay?.route ? 'cable' : 'default',
    };
  }

  #route() {
    const { cableId, cable } = this.outputs;
    if (cable && cableId) {
      clearTimeout(this.cableLost);
      this.cableLost = null;
      this.airplay?.setRoute?.({ deviceId: cableId });
    } else if (!this.airplay?.route) {
      this.airplay?.setRoute?.(null);
    } else if (!this.cableLost) {
      this.cableLost = setTimeout(() => {
        this.cableLost = null;
        this.airplay.setRoute(null);
      }, this.cableGraceMs);
      this.cableLost.unref?.();
    }
  }

  #logStates() {
    const text = this.list.map((item) => {
      const known = this.outputs.speakers.find((s) => s.name.toLowerCase() === item.name.toLowerCase());
      return `${item.name}: ${WORDS[known?.state] ?? 'waiting'}${known?.detail && known.state !== 'playing' ? ` (${known.detail})` : ''}`;
    }).join('; ');
    if (text === this.lastStates) return;
    this.lastStates = text;
    if (text) this.log(`Speakers ${text}${this.outputs.usingDefault ? '; using the Windows default' : ''}`);
  }
}
