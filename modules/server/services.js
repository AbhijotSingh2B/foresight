// The connected services (AirPlay receiver, audio helper, the ESP32 stream, phone remote, genre lookup, sharper covers) as one list
// with the same three verbs each: start, stop, restart. Used by the Services window and the Setup page.
import { setCoverSource } from './cover-setting.js';

export const SERVICE_IDS = ['airplay', 'audio', 'esp32', 'phone', 'genre', 'covers'];
export const SERVICE_ACTIONS = ['start', 'stop', 'restart'];

const COVER_NAMES = { youtube: 'From YouTube Music (Google), then iTunes (Apple)', itunesonly: 'From iTunes (Apple) only', coverart: 'From the Cover Art Archive', player: "Off: the player's own covers" };

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export class Services {
  constructor({ loop, audio = null, airplay = null, phone = null, covers = null, store, log = () => {}, pause = wait }) {
    Object.assign(this, { loop, audio, airplay, phone, covers, store, log, pause });
    this.audioStopped = false;
    this.busy = new Set();
  }

  /** [{ id, name, state: 'running'|'stopped'|'problem'|'missing', detail, busy, actions: ['start'|'stop'|'restart'] }] */
  info() {
    const s = this.loop.state();
    const list = [];
    if (this.airplay) {
      const a = this.airplay.info();
      const state = a.status === 'missing' ? 'missing' : !a.on || a.status === 'off' ? 'stopped' : a.status === 'error' ? 'problem' : 'running';
      const detail = { missing: `Not installed (${a.exe})`, stopped: 'Off', problem: a.problem || 'Not running', running: a.status === 'playing' ? `Playing${a.device ? ` from ${a.device}` : ''}` : a.status === 'starting' ? 'Starting' : `Ready as "${a.name}"` }[state];
      list.push(this.#row('airplay', 'AirPlay receiver', state, detail, state === 'missing' ? [] : ['start', 'stop', 'restart']));
    }
    if (this.audio) {
      const state = this.audioStopped ? 'stopped' : s.audio?.ok ? 'running' : 'problem';
      const detail = this.audioStopped ? 'Stopped' : s.audio?.ok ? (s.audio.device ? `Hearing ${s.audio.device}` : 'Hearing the PC') : s.audio?.message || 'No sound';
      list.push(this.#row('audio', 'Audio helper (listens to the PC)', state, detail, ['start', 'stop', 'restart']));
    }
    if (this.loop.device) {
      const w = s.wled ?? {};
      const state = !w.connected ? 'problem' : !w.output ? 'stopped' : w.override || !w.live ? 'problem' : 'running';
      const detail = !w.connected ? 'ESP32 not found' : !w.output ? 'Not streaming (the preview keeps running)' : w.override || !w.live ? 'Connected, but the ESP32 is not taking the show' : `Streaming to ${w.host}${w.fps ? `, ${Math.round(w.fps)} fps` : ''}`;
      list.push(this.#row('esp32', 'ESP32 stream (DDP)', state, detail, w.connected ? ['start', 'stop', 'restart'] : []));
    }
    if (this.phone) {
      const p = this.phone.info(true);
      list.push(this.#row('phone', 'Phone remote', p.on ? 'running' : 'stopped', p.on ? `Open ${p.url}` : 'Off', ['start', 'stop', 'restart']));
    }
    list.push(this.#row('genre', 'Genre lookup (MusicBrainz)', s.genre?.on ? 'running' : 'stopped', s.genre?.on ? 'On' : 'Off', ['start', 'stop']));
    if (this.covers) {
      const { source } = this.covers;
      list.push(this.#row('covers', 'Sharper covers', source === 'player' ? 'stopped' : 'running', COVER_NAMES[source], ['start', 'stop']));
    }
    return list;
  }

  #row(id, name, state, detail, actions) {
    return { id, name, state, detail, busy: this.busy.has(id), actions };
  }

  /** Runs one verb on one service. Resolves to true when it was done; false when it does not apply. */
  async act(id, action) {
    if (!SERVICE_IDS.includes(id) || !SERVICE_ACTIONS.includes(action)) return false;
    const row = this.info().find((r) => r.id === id);
    if (!row || !row.actions.includes(action) || this.busy.has(id)) return false;
    this.busy.add(id);
    this.log(`Services: ${action} ${row.name}`);
    try {
      await this.#run(id, action);
    } catch (err) {
      this.log(`Services: ${action} ${row.name} failed: ${err.message}`);
    } finally {
      this.busy.delete(id);
    }
    return true;
  }

  async #run(id, action) {
    const stop = { airplay: () => this.airplay.setOn(false), audio: () => this.#audioStop(), esp32: () => this.loop.setOutput(false), phone: () => this.phone.set(false), genre: () => this.loop.setGenreLookup(false), covers: () => setCoverSource(this.covers, this.store, 'player') }[id];
    const start = { airplay: () => this.airplay.setOn(true), audio: () => this.#audioStart(), esp32: () => this.loop.setOutput(true), phone: () => this.phone.set(true), genre: () => this.loop.setGenreLookup(true), covers: () => setCoverSource(this.covers, this.store, this.store.data?.coverOnline ?? 'itunes') }[id];
    if (action === 'stop') return stop();
    if (action === 'start') return start();
    if (id === 'esp32') return this.loop.reconnectDdp();
    await stop();
    await this.pause(700);
    return start();
  }

  #audioStop() {
    this.audioStopped = true;
    this.audio.stop();
  }

  #audioStart() {
    this.audioStopped = false;
    this.audio.start();
  }
}
