import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

const KEEP = 600;
const SAVE_AFTER_MS = 2000;
const SETTINGS_QUIET_MS = 800;
const TEMPO_STEP = 0.05;

const pad2 = (n) => String(n).padStart(2, '0');
const clock = (date) => [date.getHours(), date.getMinutes(), date.getSeconds()].map(pad2).join(':');
const inSong = (s) => (s == null ? '     ' : `${Math.floor(s / 60)}:${pad2(Math.floor(s % 60))}`.padStart(5));

/** A short, readable history of what the show did. It stays on this PC; the PIN is never written. */
export class EventLog {
  #file;
  #last = {};
  #settings;
  #settingsTimer = null;
  #saveTimer = null;

  constructor({ file = null, version = 'unknown', settings = {}, position = () => null, now = () => new Date(), onLine = () => {} } = {}) {
    Object.assign(this, { position, now, onLine });
    this.#file = file;
    this.#settings = { ...settings };
    this.lines = [];
    try {
      this.lines = readFileSync(file, 'utf8').split('\n').filter(Boolean).slice(-KEEP);
    } catch {
      // no earlier log
    }
    this.add(`---- Started ${version}, ${this.now().toDateString()}, ${Object.entries(settings).map(([k, v]) => `${k} ${v}`).join(', ')}`);
  }

  add(text) {
    const line = `${clock(this.now())} ${inSong(this.position())}  ${String(text).replace(/\s+/g, ' ').slice(0, 240)}`;
    this.lines.push(line);
    if (this.lines.length > KEEP) this.lines.shift();
    this.onLine(line);
    if (this.#file) this.#saveTimer ??= setTimeout(() => this.flush(), SAVE_AFTER_MS);
  }

  event({ type, strength, remembered }) {
    this.add(`${type === 'drop' ? 'DROP' : 'Hit'} ${remembered ? 'remembered' : 'heard'}, strength ${strength.toFixed(2)}`);
  }

  // A dragged slider becomes one line once it rests.
  settings(next) {
    clearTimeout(this.#settingsTimer);
    this.#settingsTimer = setTimeout(() => {
      const changed = Object.entries(next).filter(([key, value]) => this.#settings[key] !== value);
      this.#settings = { ...next };
      if (changed.length) this.add(`Set ${changed.map(([key, value]) => `${key} ${value}`).join(', ')}`);
    }, SETTINGS_QUIET_MS);
  }

  /** Call with every state; only changes become lines. */
  state(s) {
    this.#on('song', s.song?.key ?? null, () => (s.song ? `Song: ${s.song.title} - ${s.song.artist} (${inSong(s.song.duration).trim()})${s.song.mapped ? ', learned' : s.song.known ? ', heard before' : ', new'}` : 'Song: none'));
    this.#on('playing', s.song ? s.song.playing : null, () => (s.song ? (s.song.playing ? 'Playing' : 'Paused') : null));
    this.#on('moment', s.moment, () => `Mood ${s.moment}`);
    this.#on('effect', s.effect, () => `Effect ${s.effect}`);
    this.#on('strobing', s.strobing, () => (s.strobing ? 'STROBE on' : 'Strobe off'));
    this.#on('locked', s.locked, () => `BPM ${s.locked ? 'locked' : 'unsure'} at ${s.bpm.toFixed(1)}, confidence ${s.confidence.toFixed(2)}`);
    if (Math.abs(s.bpm / (this.#last.bpm ?? s.bpm) - 1) > TEMPO_STEP) this.add(`BPM changed ${this.#last.bpm.toFixed(1)} to ${s.bpm.toFixed(1)}, confidence ${s.confidence.toFixed(2)}`);
    if (this.#last.bpm === undefined || Math.abs(s.bpm / this.#last.bpm - 1) > TEMPO_STEP) this.#last.bpm = s.bpm;
    this.#on('esp', `${s.wled.connected} ${s.wled.output}`, () => `ESP32 ${s.wled.connected ? 'connected' : 'not found'}, sending ${s.wled.output ? 'on' : 'off'}, ${s.wled.count} LEDs ${s.wled.typeId}`);
    this.#on('audio', `${s.audio.ok} ${s.audio.device} ${s.audio.message}`, () => (s.audio.ok ? `Sound from ${s.audio.device}` : `Sound problem: ${s.audio.message}`));
    this.#on('refining', s.refining, () => (s.refining ? 'Studying the last song' : 'Finished studying'));
    this.#on('limited', s.sim.limited > 0.02, () => (s.sim.limited > 0.02 ? `Power limit dimming ${Math.round(s.sim.limited * 100)}%` : 'Power limit no longer dimming'));
  }

  flush() {
    clearTimeout(this.#saveTimer);
    this.#saveTimer = null;
    if (!this.#file) return;
    try {
      mkdirSync(dirname(this.#file), { recursive: true });
      writeFileSync(this.#file, `${this.lines.join('\n')}\n`);
    } catch {
      // the log is a convenience; losing it must not disturb the show
    }
  }

  stop() {
    clearTimeout(this.#settingsTimer);
    this.flush();
  }

  #on(key, value, describe) {
    if (this.#last[key] === value) return;
    const first = !(key in this.#last);
    this.#last[key] = value;
    const text = describe();
    if (text && !(first && !value)) this.add(text);
  }
}
