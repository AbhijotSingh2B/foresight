import { EventEmitter } from 'node:events';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MessageParser, JSON_MESSAGE } from './parser.js';

export { MessageParser };

const HELPER_PATH = path.join(path.dirname(fileURLToPath(import.meta.url)), 'helper.py');
const EXIT_MISSING_PACKAGE = 3;
const STDERR_TAIL_CHARS = 1500;
const MIN_DELAY_SECONDS = 0.5;
const MAX_DELAY_SECONDS = 3;
const DEFAULT_BACKOFF = { baseMs: 500, maxMs: 10000, stableMs: 10000 };

/** Where to look for Python, in order. Each one is tried only if the one before cannot run the helper. */
export function pythonCandidates({ env = process.env, home = os.homedir(), exists = existsSync } = {}) {
  const candidates = [];
  if (env.LIGHTSHOW_PYTHON) candidates.push({ command: env.LIGHTSHOW_PYTHON, args: [] });
  const venvPython = path.join(home, '.venvs', 'wled-lightshow', 'Scripts', 'python.exe');
  if (exists(venvPython)) candidates.push({ command: venvPython, args: [] });
  candidates.push({ command: 'py', args: ['-3.12'] });
  return candidates;
}

export const MAX_SPEAKERS = 4;
export const MAX_SPEAKER_MS = 500;

/** Validates a speaker list: up to 4 unique names, delay a whole number of ms from 0 to 500. */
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

const str = (v) => (typeof v === 'string' ? v : '');
function cleanOutputs(json) {
  return {
    devices: (Array.isArray(json.devices) ? json.devices : []).filter((d) => d && typeof d.name === 'string').map((d) => ({ name: d.name, default: d.default === true })),
    cableId: str(json.cableId),
    cable: json.cable === true,
    usingDefault: json.usingDefault !== false,
    speakers: (Array.isArray(json.speakers) ? json.speakers : []).filter((x) => x && typeof x.name === 'string')
      .map((x) => ({ name: x.name, delayMs: Number.isFinite(x.delayMs) ? x.delayMs : 0, state: str(x.state), detail: str(x.detail) })),
  };
}

export class AudioCapture extends EventEmitter {
  #candidates;
  #helperPath;
  #env;
  #backoff;
  #candidateIndex = 0;
  #child = null;
  #timer = null;
  #failures = 0;
  #running = false;
  #delay = { on: false, seconds: 1, ready: false, input: '', output: '', problem: '' };
  #lastDelay = '';
  #speakers = [];
  #volume = 100;

  constructor({ candidates, helperPath = HELPER_PATH, env = {}, backoff = {} } = {}) {
    super();
    this.#candidates = candidates;
    this.#helperPath = helperPath;
    this.#env = env;
    this.#backoff = { ...DEFAULT_BACKOFF, ...backoff };
  }

  start() {
    if (this.#running) return;
    this.#running = true;
    this.#candidateIndex = 0;
    this.#failures = 0;
    this.#launch(this.#candidates ?? pythonCandidates());
  }

  /** Turn delayed playback on or off and set how late the speakers play (0.5 to 3 s). Samples stay undelayed. */
  setDelay(setting) {
    const { on, seconds } = setting ?? {};
    const next = { ...this.#delay };
    if (typeof on === 'boolean') next.on = on;
    if (Number.isFinite(seconds)) next.seconds = Math.min(MAX_DELAY_SECONDS, Math.max(MIN_DELAY_SECONDS, seconds));
    this.#delay = next;
    this.#sendDelay();
    this.#emitDelay();
  }

  /** Which speakers to play to: [{ name, delayMs }], up to 4, delay 0 to 500 ms. Empty means the Windows default. */
  setSpeakers(list) {
    this.#speakers = cleanSpeakers(list);
    this.#sendSpeakers();
  }

  /** How loud the cable's sound is played on the speakers, 0 to 100. The show hears it unchanged. */
  setVolume(level) {
    this.#volume = level;
    this.#sendVolume();
  }

  #sendVolume() {
    const child = this.#child;
    if (!child || child.stdin.destroyed) return;
    child.stdin.write(`${JSON.stringify({ type: 'volume', level: this.#volume })}\n`);
  }

  #sendSpeakers() {
    const child = this.#child;
    if (!child || child.stdin.destroyed) return;
    child.stdin.write(`${JSON.stringify({ type: 'speakers', list: this.#speakers })}\n`);
  }

  #sendDelay() {
    const child = this.#child;
    if (!child || child.stdin.destroyed) return;
    const { on, seconds } = this.#delay;
    child.stdin.write(`${JSON.stringify({ type: 'delay', on, seconds })}\n`);
  }

  // Say so on every change of the delay state, and only then.
  #emitDelay(changes = {}) {
    this.#delay = { ...this.#delay, ...changes };
    const state = JSON.stringify(this.#delay);
    if (state === this.#lastDelay) return;
    this.#lastDelay = state;
    this.emit('delay', { ...this.#delay });
  }

  stop() {
    this.#running = false;
    clearTimeout(this.#timer);
    this.#timer = null;
    const child = this.#child;
    this.#child = null;
    if (child) {
      child.stdin.destroy();
      child.kill();
    }
    this.emit('status', { type: 'status', state: 'stopped' });
    this.#emitDelay({ ready: false, input: '', output: '', problem: '' });
    this.#emitNoOutputs();
  }

  // Without a helper nothing forwards the cable, so whoever sends sound into it must hear that it is gone.
  #emitNoOutputs() {
    this.emit('outputs', cleanOutputs({}));
  }

  #launch(candidates) {
    const candidate = candidates[this.#candidateIndex];
    const child = spawn(candidate.command, [...candidate.args, this.#helperPath], {
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
      env: { ...process.env, ...this.#env },
    });
    this.#child = child;
    this.#sendDelay();
    this.#sendSpeakers();
    this.#sendVolume();
    const startedAt = Date.now();
    const parser = new MessageParser();
    let received = false;
    let finished = false;
    let stderrTail = '';

    const finish = (code, spawnError) => {
      if (finished) return;
      finished = true;
      if (this.#child !== child) return;
      this.#child = null;
      this.#handleEnd({ candidates, code, spawnError, received, stderrTail, ranMs: Date.now() - startedAt });
    };

    child.stdout.on('data', (chunk) => {
      if (this.#child !== child) return;
      try {
        for (const message of parser.push(chunk)) {
          received = true;
          this.#dispatch(message);
        }
      } catch (error) {
        this.#report(error.message);
        child.kill();
      }
    });
    child.stderr.on('data', (chunk) => {
      stderrTail = (stderrTail + chunk).slice(-STDERR_TAIL_CHARS);
    });
    child.stdin.on('error', () => {});
    child.on('error', (error) => finish(null, error));
    child.on('exit', (code) => finish(code));
  }

  #handleEnd({ candidates, code, spawnError, received, stderrTail, ranMs }) {
    if (!this.#running) return;
    if (code === EXIT_MISSING_PACKAGE) {
      this.#giveUp();
      return;
    }
    if (!received) {
      if (this.#candidateIndex + 1 < candidates.length) {
        this.#candidateIndex += 1;
        this.#launch(candidates);
        return;
      }
      const detail = spawnError ? spawnError.message : stderrTail.trim();
      this.#report(
        'The audio helper could not start. Install Python 3.12 and run "pip install PyAudioWPatch", ' +
          `or set LIGHTSHOW_PYTHON to a python.exe that has it.${detail ? ` (${detail})` : ''}`,
      );
      this.#giveUp();
      return;
    }
    if (ranMs >= this.#backoff.stableMs) this.#failures = 0;
    const delayMs = Math.min(this.#backoff.maxMs, this.#backoff.baseMs * 2 ** this.#failures);
    this.#failures += 1;
    this.emit('status', { type: 'status', state: 'restarting', delayMs });
    this.#emitDelay({ ready: false, input: '', output: '', problem: 'The audio helper stopped; restarting it' });
    this.#timer = setTimeout(() => {
      this.#timer = null;
      this.#launch(candidates);
    }, delayMs);
  }

  #giveUp() {
    this.#running = false;
    this.#emitDelay({ ready: false, input: '', output: '', problem: 'The audio helper is not running' });
    this.#emitNoOutputs();
    this.emit('status', { type: 'status', state: 'failed' });
  }

  #dispatch(message) {
    if (message.type !== JSON_MESSAGE) {
      this.emit('samples', message.samples);
      return;
    }
    const { json } = message;
    if (json.type === 'format') this.emit('format', { rate: json.rate, device: json.device });
    else if (json.type === 'delay') {
      this.#emitDelay({ ready: json.ready === true, input: json.input ?? '', output: json.output ?? '', problem: json.problem ?? '' });
    } else if (json.type === 'status') this.emit('status', json);
    else if (json.type === 'outputs') this.emit('outputs', cleanOutputs(json));
    else if (json.type === 'glitches') this.emit('glitches', json);
    else if (json.type === 'error') this.#report(json.message);
  }

  // An 'error' event with no listener would throw and take the whole show down.
  #report(message) {
    if (this.listenerCount('error') > 0) this.emit('error', { message });
  }
}
