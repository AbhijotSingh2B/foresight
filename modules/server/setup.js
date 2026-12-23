import { execFile } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ANSWER_IDS, SPEAKER_KINDS, buildChecklist, combineConsent, parseConsent, remaining } from './setup-checks.js';

const CONSENT = 'Software\\Microsoft\\Windows\\CurrentVersion\\CapabilityAccessManager\\ConsentStore\\microphone';
const MIC_KEYS = [`HKCU\\${CONSENT}`, `HKCU\\${CONSENT}\\NonPackaged`, `HKLM\\${CONSENT}`];
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const MIC_RECHECK_MS = 30_000;

/** Reads one registry value with `reg query` (read only). Resolves to the printed text, or '' when it fails. */
export function readRegistry(key, { run = execFile, platform = process.platform } = {}) {
  if (platform !== 'win32') return Promise.resolve('');
  return new Promise((resolve) => {
    try {
      run('reg', ['query', key, '/v', 'Value'], { timeout: 4000, windowsHide: true }, (err, out) => resolve(err ? '' : String(out)));
    } catch {
      resolve('');
    }
  });
}

/** Windows' microphone privacy switches: 'allowed', 'denied' or 'unknown'. Only reads the registry. */
export async function readMicrophoneAccess(read = readRegistry) {
  return combineConsent(await Promise.all(MIC_KEYS.map(async (key) => parseConsent(await read(key)))));
}

/**
 * The guided setup. Holds what the checklist needs beyond the show's own state (the Windows microphone answer,
 * the ESP32 scan, what the owner has answered) and turns it all into `info()`. It never touches WLED settings:
 * scanning only asks each address for /json/info.
 */
export class Setup extends EventEmitter {
  constructor({ store, loop, device = null, speakers = null, airplay = null, phone = null, services = null, readMic = readMicrophoneAccess, root = ROOT, run = execFile, platform = process.platform, log = () => {}, now = Date.now }) {
    super();
    Object.assign(this, { store, loop, device, speakers, airplay, phone, services, readMic, root, run, platform, log, now });
    this.shortcuts = { state: 'idle', message: '' };
    this.checkedAt = 0;
    this.mic = 'unknown';
    this.micAt = 0;
    this.micBusy = false;
    this.scanState = { running: false, found: [], at: 0 };
    this.last = '';
    this.timer = null;
  }

  get data() {
    return this.store.data.setup;
  }

  start(everyMs = 1000) {
    this.recheck();
    this.timer = setInterval(() => this.#tick(), everyMs);
    this.timer.unref?.();
  }

  stop() {
    clearInterval(this.timer);
    this.timer = null;
  }

  #tick() {
    const audioBad = this.loop.audioInfo?.ok === false || Boolean(this.loop.delayInfo?.problem);
    if (audioBad && this.now() - this.micAt > MIC_RECHECK_MS) this.recheck();
    const json = JSON.stringify(this.info(true));
    if (json !== this.last) {
      this.last = json;
      this.emit('change');
    }
  }

  /** Looks at the Windows microphone privacy switches again (also asked for by the "Check again" buttons). */
  async recheck() {
    if (this.micBusy) return;
    this.micBusy = true;
    try {
      this.mic = await this.readMic();
      this.micAt = this.now();
      this.checkedAt = this.micAt;
    } catch {
      this.mic = 'unknown';
    } finally {
      this.micBusy = false;
    }
    this.last = '';
  }

  /** Runs launcher/make-shortcuts.ps1 for the Desktop: "Light show" and "Stop light show". Never start-at-login. */
  makeShortcuts() {
    if (this.shortcuts.state === 'running') return;
    if (this.platform !== 'win32') {
      this.shortcuts = { state: 'error', message: 'Shortcuts can only be made on Windows.' };
      this.last = '';
      return;
    }
    this.shortcuts = { state: 'running', message: 'Making shortcuts.' };
    const script = join(this.root, 'launcher', 'make-shortcuts.ps1');
    try {
      this.run('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script], { timeout: 20_000, windowsHide: true }, (err) => {
        if (err) {
          this.shortcuts = { state: 'error', message: `Could not make the shortcuts: ${err.message}` };
        } else {
          this.shortcuts = { state: 'done', message: 'Made "Light show", "Stop light show" and "Light show services" on the Desktop.' };
          this.answer('launcher');
        }
        this.log(`Setup: ${this.shortcuts.message}`);
        this.last = '';
      });
    } catch (err) {
      this.shortcuts = { state: 'error', message: `Could not make the shortcuts: ${err.message}` };
    }
    this.last = '';
  }

  /** Looks for WLED devices on the local network. At most one scan runs at a time. */
  async scan() {
    if (this.scanState.running || !this.device?.scan) return;
    this.scanState = { running: true, found: [], at: this.now() };
    this.emit('change');
    try {
      const found = await this.device.scan();
      this.scanState = { running: false, found: Array.isArray(found) ? found : [], at: this.now() };
      this.log(`Setup: scan found ${this.scanState.found.length} WLED device${this.scanState.found.length === 1 ? '' : 's'}`);
    } catch (err) {
      this.scanState = { running: false, found: [], at: this.now() };
      this.log(`Setup: scan failed: ${err.message}`);
    }
    this.last = '';
  }

  /** Points the show at one of the scanned devices and remembers it. */
  async useDevice(host) {
    if (!this.device?.retarget || !this.scanState.found.some((d) => d.host === host)) return false;
    const status = await this.device.retarget(host);
    if (status?.connected) {
      this.store.data.device = { host: status.host, mac: String(status.mac ?? '') };
      this.store.save();
      this.log(`Setup: using the ESP32 at ${status.host}`);
    }
    this.last = '';
    return Boolean(status?.connected);
  }

  answer(id) {
    if (!ANSWER_IDS.includes(id) || this.data.answered.includes(id)) return;
    this.data.answered = [...this.data.answered, id];
    this.store.save();
    this.last = '';
  }

  /** One tap for the speaker question: Delayed mode on (when the cable is there) and a starting light offset. */
  setSpeakerKind(kind) {
    const choice = SPEAKER_KINDS[kind];
    if (!choice) return;
    this.data.speakerKind = kind;
    this.loop.setDelay(true, this.loop.delayInfo.seconds);
    this.loop.setTiming('delayed', choice.ms);
    this.log(`Setup: ${choice.label}, lights ${choice.ms} ms later in Delayed mode`);
    this.answer('speakers');
    this.store.save();
    this.last = '';
  }

  /** Marks setup finished (or open again). The page stops nudging once it is finished and nothing is wrong. */
  setDone(on) {
    this.data.done = on === true;
    this.store.save();
    this.last = '';
  }

  /** `local` is the PC page; a phone gets the checklist without the device list and phone PIN. */
  info(local = true) {
    const state = this.loop.state();
    const items = buildChecklist({
      wled: state.wled,
      audio: state.audio,
      delay: state.delay,
      power: state.power,
      genre: state.genre,
      timing: state.timing,
      previewStrip: state.previewStrip,
      speakers: this.speakers?.info() ?? null,
      airplay: this.airplay?.info() ?? null,
      phone: local ? this.phone?.info(true) ?? null : null,
      mic: this.mic,
      setup: this.data,
      scan: this.scanState,
      local,
    });
    return {
      done: this.data.done,
      first: Boolean(this.store.fresh) && !this.data.done,
      remaining: remaining(items),
      problems: items.filter((i) => i.status === 'problem').length,
      mic: this.mic,
      services: local ? this.services?.info() ?? [] : [],
      checkedAt: this.checkedAt,
      shortcuts: this.shortcuts,
      scan: local ? { running: this.scanState.running, found: this.scanState.found } : { running: false, found: [] },
      items,
    };
  }
}
