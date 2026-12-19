import { spawn as nodeSpawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { existsSync } from 'node:fs';
import { UXPLAY_BIN_DIR, UXPLAY_EXE } from './paths.js';
import { AirPlayFeed } from './feed.js';

export const DEFAULT_NAME = 'Light show';
export const NAME_PATTERN = /^[\w .'-]{1,40}$/;
const BACKOFF = [2000, 5000, 15000, 30000];
const STABLE_MS = 30_000;

/** Audio-only flags: no video window, play to the default Windows device, accept a new sender without asking. */
export const DEVICE_ID = /^\{[0-9.]+\}\.\{[0-9a-f-]+\}$/i;
export function uxplayArgs(name, route = null) {
  // route.deviceId: play into that Windows output (the VB-CABLE input) instead of the default one.
  const sink = route && DEVICE_ID.test(route.deviceId ?? '') ? `wasapisink device="${route.deviceId}"` : 'wasapisink';
  return ['-n', name, '-vs', '0', '-as', sink, '-nohold'];
}

/**
 * Runs UxPlay (an AirPlay receiver) as a child process while it is switched on.
 * status: off | starting | ready | playing | error | missing. Events: 'status' (info), 'log' (line), 'now' (song snapshot or null), 'art' (image Buffer or null).
 */
export class AirPlay extends EventEmitter {
  constructor({ on = false, name = DEFAULT_NAME, exe = UXPLAY_EXE, binDir = UXPLAY_BIN_DIR, spawn = nodeSpawn, exists = existsSync, platform = process.platform, backoff = BACKOFF, setTimer = setTimeout, clearTimer = clearTimeout, now = Date.now, makeFeed = () => new AirPlayFeed({ now }) } = {}) {
    super();
    Object.assign(this, { exe, binDir, spawn, exists, platform, backoff, setTimer, clearTimer, now, makeFeed });
    this.feed = null;
    this.on_ = on === true;
    this.name = NAME_PATTERN.test(name) ? name : DEFAULT_NAME;
    this.status = 'off';
    this.device = '';
    this.problem = '';
    this.child = null;
    this.retry = null;
    this.failures = 0;
    this.startedAt = 0;
    this.route = null;
  }

  get enabled() {
    return this.on_;
  }

  info() {
    return { on: this.on_, name: this.name, status: this.status, device: this.device, problem: this.problem, route: this.route ? 'cable' : 'default', exe: this.exe, installed: this.status !== 'missing' };
  }

  /** Call once after the app is up; starts the receiver if the saved setting says on. */
  start() {
    if (this.on_) this.#launch();
  }

  setOn(on) {
    if (typeof on !== 'boolean' || on === this.on_) return;
    this.on_ = on;
    if (on) {
      this.failures = 0;
      this.#launch();
    } else {
      this.#halt();
      this.#set('off');
      this.emit('log', 'AirPlay receiver off');
    }
  }

  /** Where the sound goes: null for the Windows default, or { deviceId } for the cable. A restart (which drops the phone) only if that really changes. */
  setRoute(route) {
    const next = route && DEVICE_ID.test(route.deviceId ?? '') ? { deviceId: route.deviceId } : null;
    if ((next?.deviceId ?? '') === (this.route?.deviceId ?? '')) return false;
    this.route = next;
    this.emit('log', `AirPlay sound goes ${next ? 'through the cable to the chosen speakers' : 'to the Windows default speakers'}`);
    if (this.on_ && this.child) {
      this.#halt();
      this.#launch();
    }
    this.emit('status', this.info());
    return true;
  }

  setName(name) {
    if (!NAME_PATTERN.test(name) || name === this.name) return false;
    this.name = name;
    if (this.on_ && this.child) {
      this.#halt();
      this.#launch();
    }
    return true;
  }

  /** Stops the child and its helpers; used when the app exits. */
  stop() {
    this.on_ = false;
    this.#halt();
  }

  #set(status, extra = {}) {
    this.status = status;
    this.device = extra.device ?? '';
    this.problem = extra.problem ?? '';
    this.emit('status', this.info());
  }

  #launch() {
    this.clearTimer(this.retry);
    this.retry = null;
    if (this.child) return;
    if (!this.exists(this.exe)) {
      this.#set('missing', { problem: `Not installed: ${this.exe}` });
      this.emit('log', `AirPlay receiver not installed (looked for ${this.exe})`);
      return;
    }
    this.#set('starting');
    let child;
    try {
      const feedArgs = this.#openFeed();
      child = this.spawn(this.exe, [...uxplayArgs(this.name, this.route), ...feedArgs], {
        env: { ...process.env, PATH: `${this.binDir};${process.env.PATH ?? ''}` },
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (err) {
      this.#closeFeed();
      this.#crashed(`could not start: ${err.message}`);
      return;
    }
    this.child = child;
    this.startedAt = this.now();
    let tail = '';
    const onData = (chunk) => {
      tail += String(chunk);
      const lines = tail.split(/\r\n|\r|\n/); // progress lines end in a bare CR
      tail = lines.pop();
      for (const line of lines) if (this.child === child) this.#line(line);
    };
    child.stdout?.on('data', onData);
    child.stderr?.on('data', onData);
    child.on('error', (err) => {
      if (this.child !== child) return;
      this.child = null;
      this.#closeFeed();
      this.#crashed(err.message);
    });
    child.on('exit', (code, signal) => {
      if (this.child !== child) return;
      this.child = null;
      this.#closeFeed();
      if (this.on_) this.#crashed(`stopped (${signal ?? `code ${code}`})`);
    });
  }

  #line(raw) {
    const line = raw.trim();
    if (!line) return;
    this.feed?.line(line);
    if (/Initialized server socket|server_info|Listening|ready/i.test(line) && this.status === 'starting') {
      this.failures = 0;
      this.#set('ready');
      this.emit('log', `AirPlay receiver on, name ${this.name}`);
      return;
    }
    const from = /connection request from (.+?) \(/i.exec(line) ?? /Accepted client.*?\(name (.+?)\)/i.exec(line);
    if (from) {
      this.#set('playing', { device: from[1] });
      this.emit('log', `AirPlay playing from ${from[1]}`);
      return;
    }
    if (/lost connection with client/i.test(line) && this.status === 'playing') {
      this.#set('ready');
      return;
    }
    if (/^\W*ERROR|gst.*(error|failed)|could not/i.test(line)) {
      this.problem = line.slice(0, 200);
      this.emit('log', `AirPlay receiver: ${this.problem}`);
      this.emit('status', this.info());
    }
  }

  /** The temp files for song info, cover art and the connection signal; failing here only loses song info. */
  #openFeed() {
    this.#closeFeed();
    try {
      const feed = this.makeFeed();
      const args = feed.open();
      feed.on('now', (info) => this.emit('now', info));
      feed.on('art', (image) => this.emit('art', image));
      feed.on('disconnected', () => {
        if (this.status === 'playing') {
          this.#set('ready');
          this.emit('log', 'AirPlay sender disconnected');
        }
      });
      this.feed = feed;
      return args;
    } catch (err) {
      this.emit('log', `AirPlay song info unavailable: ${err.message}`);
      return [];
    }
  }

  #closeFeed() {
    const feed = this.feed;
    this.feed = null;
    feed?.close();
    feed?.removeAllListeners();
  }

  #crashed(why) {
    this.device = '';
    if (!this.on_) return;
    if (this.now() - this.startedAt > STABLE_MS) this.failures = 0;
    const wait = this.backoff[Math.min(this.failures, this.backoff.length - 1)];
    this.failures++;
    this.#set('error', { problem: `${why}; trying again in ${Math.round(wait / 1000)} s` });
    this.emit('log', `AirPlay receiver error: ${why}; trying again in ${Math.round(wait / 1000)} s`);
    this.retry = this.setTimer(() => this.#launch(), wait);
    this.retry?.unref?.();
  }

  #halt() {
    this.clearTimer(this.retry);
    this.retry = null;
    const child = this.child;
    this.child = null;
    this.device = '';
    this.#closeFeed();
    if (!child) return;
    try {
      if (this.platform === 'win32' && child.pid) {
        const killer = this.spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
        killer?.on?.('error', () => {});
        killer?.unref?.();
      } else {
        child.kill();
      }
    } catch {
      // already gone
    }
  }
}
