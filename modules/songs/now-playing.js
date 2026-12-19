import { EventEmitter } from 'node:events';
import { spawn as spawnProcess } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const WATCH_SCRIPT = fileURLToPath(new URL('./watch.ps1', import.meta.url));
const JITTER_SECONDS = 0.5;
// Players report adverts as songs; anything this short is shown but never remembered or studied.
const CLIP_SECONDS = 45;
// A position this far from where the song should be is a seek, not drift.
const SEEK_SECONDS = 2;
// Back restarts the song when it is further in than this; sooner than that it goes to the previous track.
export const BACK_RESTART_SECONDS = 3;
// After our own seek, a stale report from the player is ignored for this long.
const SEEK_GRACE_MS = 1500;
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
  #now;
  #grace = null;

  constructor({ spawn = spawnProcess, script = WATCH_SCRIPT, now = Date.now } = {}) {
    super();
    this.#now = now;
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

  /**
   * Sends a playback command to the player through the watcher process.
   * action: 'toggle' | 'next' | 'back' | 'seek' (seconds). Returns the line sent, or null when nothing was sent.
   */
  control(action, seconds) {
    const song = this.current;
    const stdin = this.#child?.stdin;
    if (!song || !stdin || stdin.destroyed || !stdin.writable) return null;
    let line = null;
    if (action === 'toggle') line = 'toggle';
    else if (action === 'next') line = 'next';
    else if (action === 'back') {
      const position = this.positionAt(this.#now());
      line = position !== null && position > BACK_RESTART_SECONDS && song.seekable ? 'seek 0' : 'prev';
    } else if (action === 'seek') {
      if (!song.seekable || !(song.duration > 0) || !Number.isFinite(seconds)) return null;
      line = `seek ${Math.round(Math.min(Math.max(seconds, 0), song.duration) * 1e7)}`;
    }
    if (!line) return null;
    stdin.write(`${line}\n`);
    if (line.startsWith('seek')) this.#seekedTo(Number(line.slice(5)) / 1e7);
    return line;
  }

  #seekedTo(seconds) {
    const now = this.#now();
    this.current = { ...this.current, position: seconds };
    this.#updatedAt = now;
    this.#grace = { until: now + SEEK_GRACE_MS, target: seconds };
    this.emit('seek', { position: seconds, key: this.current.key, manual: true });
  }

  #launch() {
    const child = this.#spawn(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', this.#script, '-ParentId', String(process.pid)],
      { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] },
    );
    this.#child = child;
    this.#buffer = '';
    child.stdout.setEncoding('utf8');
    child.stdin?.on?.('error', () => {});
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

    if (changed) this.#grace = null;
    const grace = this.#grace;
    if (grace && !changed && position !== null) {
      if (this.#now() < grace.until && Math.abs(position - (grace.target + (this.#now() - (grace.until - SEEK_GRACE_MS)) / 1000 * (playing ? 1 : 0))) > SEEK_SECONDS) return;
      this.#grace = null;
    }
    const jumped = !changed && position !== null && previous.position !== null && this.#jumpedFrom(previous, position, updatedAt);

    this.current = {
      key, title, artist, duration, position, playing,
      clip: duration > 0 && duration < CLIP_SECONDS,
      seekable: info.seekable !== false && position !== null && duration > 0,
      canNext: info.canNext !== false,
      canPrev: info.canPrev !== false,
    };
    this.#updatedAt = updatedAt;
    if (changed) this.emit('change', this.current);
    else if (jumped) this.emit('seek', { position, key, manual: false });
  }

  #jumpedFrom(previous, position, updatedAt) {
    const elapsed = previous.playing ? (updatedAt - this.#updatedAt) / 1000 : 0;
    return Math.abs(position - (previous.position + elapsed)) > SEEK_SECONDS;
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
