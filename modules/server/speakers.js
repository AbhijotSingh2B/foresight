import { EventEmitter } from 'node:events';

export const MAX_SPEAKERS = 4;
export const MAX_SPEAKER_MS = 500;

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
 * Phone -> AirPlay -> UxPlay -> CABLE Input -> helper -> every chosen speaker. UxPlay is restarted
 * (which drops the phone) only when it has to change between the Windows default and the cable.
 */
export class Speakers extends EventEmitter {
  constructor({ store, audio = null, airplay = null, loop = null, log = () => {} }) {
    super();
    Object.assign(this, { store, audio, airplay, loop, log });
    this.outputs = { devices: [], cableId: '', cable: false, usingDefault: true, speakers: [] };
    this.lastStates = '';
    audio?.on?.('outputs', (outputs) => {
      this.outputs = outputs;
      this.#logStates();
      this.#route();
      this.emit('change');
    });
    loop?.on?.('delay', () => this.#route());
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

  #delayed() {
    return this.loop?.delayInfo?.on === true;
  }

  // The AirPlay sound goes through the cable when speakers are chosen or Delayed mode is on, and the cable works.
  #route() {
    const { cableId, cable } = this.outputs;
    const want = (this.list.length > 0 || this.#delayed()) && cable && cableId;
    this.airplay?.setRoute?.(want ? { deviceId: cableId } : null);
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
