import { EventEmitter } from 'node:events';
import { spawn as spawnProcess } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const WATCH_SCRIPT = fileURLToPath(new URL('./watch.ps1', import.meta.url));
const JITTER_SECONDS = 0.5;
// Players report adverts as songs; anything this short is shown but never remembered or studied.
const CLIP_SECONDS = 45;
const RESTART_MIN_MS = 1000;
const RESTART_MAX_MS = 30000;

export class NowPlaying extends EventEmitter {
  current = null;
  #updatedAt = null;
  #spawn;
  #script;
  #child = null;
  #running = false;
  #restartTimer = null;
  #restartDelay = RESTART_MIN_MS;
  #buffer = '';

  constructor({ spawn = spawnProcess, script = WATCH_SCRIPT } = {}) {
    super();
    this.#spawn = spawn;
    this.#script = script;
  }

  start() {
    if (this.#running) return;
    this.#running = true;
    this.#restartDelay = RESTART_MIN_MS;
    this.#launch();
  }

  stop() {
    this.#running = false;
    clearTimeout(this.#restartTimer);
    this.#restartTimer = null;
    const child = this.#child;
    this.#child = null;
    child?.kill();
    this.#apply(null);
  }

  positionAt(nowMs) {
    const song = this.current;
    if (!song || song.clip || !(song.duration > 0) || song.position === null) return null;
    const elapsed = song.playing ? (nowMs - this.#updatedAt) / 1000 : 0;
    return Math.min(Math.max(song.position + elapsed, 0), song.duration);
  }

  #launch() {
    const child = this.#spawn(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', this.#script, '-ParentId', String(process.pid)],
      { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] },
    );
    this.#child = child;
    this.#buffer = '';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk) => this.#onData(child, chunk));
    child.on('error', () => this.#onExit(child));
    child.on('exit', () => this.#onExit(child));
  }

  #onData(child, chunk) {
    if (child !== this.#child) return;
    this.#buffer += chunk;
    let end;
    while ((end = this.#buffer.indexOf('\n')) !== -1) {
      const line = this.#buffer.slice(0, end).trim();
      this.#buffer = this.#buffer.slice(end + 1);
      if (line) this.#onLine(line);
    }
  }

  #onLine(line) {
    let parsed;
    try {
      parsed = JSON.parse(line);
    } catch {
      return;
    }
    if (parsed !== null && typeof parsed !== 'object') return;
    this.#restartDelay = RESTART_MIN_MS;
    this.#apply(parsed);
  }

  #onExit(child) {
    if (child !== this.#child) return;
    this.#child = null;
    this.#apply(null);
    if (this.#running) this.#scheduleRestart();
  }

  #scheduleRestart() {
    this.#restartTimer = setTimeout(() => {
      this.#restartTimer = null;
      if (this.#running) this.#launch();
    }, this.#restartDelay);
    this.#restartDelay = Math.min(this.#restartDelay * 2, RESTART_MAX_MS);
  }

  #apply(info) {
    if (!info) {
      if (this.current) {
        this.current = null;
        this.#updatedAt = null;
        this.emit('change', null);
      }
      return;
    }
    const title = text(info.title);
    const artist = text(info.artist);
    const duration = Number.isFinite(info.duration) && info.duration > 0 ? info.duration : 0;
    const playing = info.playing === true;
    const known = Number.isFinite(info.position) && Number.isFinite(info.updatedAt);
    const position = known ? Math.max(info.position, 0) : null;
    const updatedAt = known ? info.updatedAt : null;
    const key = songKey(artist, title, duration);

    const previous = this.current;
    const changed = !previous || previous.key !== key || previous.playing !== playing;
    if (!changed && this.#isJitter(position, updatedAt)) return;

    this.current = { key, title, artist, duration, position, playing, clip: duration > 0 && duration < CLIP_SECONDS };
    this.#updatedAt = updatedAt;
    if (changed) this.emit('change', this.current);
  }

  #isJitter(position, updatedAt) {
    const song = this.current;
    if (position === null || song.position === null) return false;
    const elapsed = song.playing ? (updatedAt - this.#updatedAt) / 1000 : 0;
    return Math.abs(position - (song.position + elapsed)) < JITTER_SECONDS;
  }
}

function text(value) {
  return typeof value === 'string' ? value : '';
}

function normalise(value) {
  return value.replace(/\s+/g, ' ').trim().toLowerCase();
}

function songKey(artist, title, duration) {
  return `${normalise(artist)}|${normalise(title)}|${Math.round(duration)}`;
}
