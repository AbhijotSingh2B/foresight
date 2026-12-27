import { copyFileSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { sanitiseSettings } from './messages.js';
import { DELAY_DEFAULT, DELAY_RANGE, clampTiming, validTiming } from './lookahead.js';
import { POWER_LIMIT_RANGE } from './power.js';
import { cleanPresets, cleanSpeakers } from './speakers.js';
import { cleanPreviewStrip } from './preview-strip.js';
import { cleanSegments } from '../layout/index.js';
import { ANSWER_IDS, SPEAKER_KINDS } from './setup-checks.js';

export const SHOW_DEFAULTS = {
  theme: 'neon',
  brightness: 0.8,
  energy: 0.6,
  strobeMode: 'full',
  strobePower: 1,
  autoStrobe: true,
  effect: 'auto',
  strobePattern: 'auto',
  strobeShape: 'auto',
  strobeSteps: 'x...x...x...x...',
};

export const MAX_LEDS = 1500;
export const SHIFT_MAX_MS = 10_000; // lyrics delay, either way
const DEFAULT_PORT = 4100;

// { systemId: { sliderId: number } } with nothing else; ranges are checked by the show loop, which knows the configs.
function cleanShape(input) {
  const out = {};
  if (!input || typeof input !== 'object') return out;
  for (const [system, values] of Object.entries(input)) {
    if (!/^[\w-]{1,40}$/.test(system) || !values || typeof values !== 'object') continue;
    const clean = {};
    for (const [id, v] of Object.entries(values)) if (/^[\w-]{1,40}$/.test(id) && typeof v === 'number' && Number.isFinite(v)) clean[id] = v;
    out[system] = clean;
  }
  return out;
}

const isInt = (v, min, max) => Number.isInteger(v) && v >= min && v <= max;

// The saved settings, {} when there are none to use. `writable` is false when saving would destroy
// a file we could neither read nor copy; `damaged` is true when there is a file that could not be used.
function readSettings(file, log) {
  let text;
  try {
    text = readFileSync(file, 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') return { saved: {}, writable: true, damaged: false };
    log(`Settings could not be read (${err.message}). Using defaults and leaving ${file} as it is.`);
    return { saved: {}, writable: false, damaged: true };
  }
  try {
    const parsed = JSON.parse(text);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('not a settings object');
    return { saved: parsed, writable: true, damaged: false };
  } catch (err) {
    try {
      copyFileSync(file, `${file}.bad`);
    } catch (copyError) {
      log(`Settings are damaged (${err.message}) and could not be copied (${copyError.message}). Leaving ${file} as it is.`);
      return { saved: {}, writable: false, damaged: true };
    }
    log(`Settings are damaged (${err.message}). Using defaults; the old file is kept as ${file}.bad`);
    return { saved: {}, writable: true, damaged: true };
  }
}

export function loadStore(file, { delayMs = 500, log = () => {} } = {}) {
  const { saved, writable, damaged } = readSettings(file, log);
  const { sensitivity = 0.5, ...showSaved } = sanitiseSettings({ ...saved.show, sensitivity: saved.sensitivity });
  const device = saved.device ?? {};
  const data = {
    port: isInt(saved.port, 1024, 65535) ? saved.port : DEFAULT_PORT,
    device: {
      host: typeof device.host === 'string' && /^[\w.:-]{0,253}$/.test(device.host) ? device.host : '',
      mac: typeof device.mac === 'string' && /^[0-9a-f:-]{0,17}$/i.test(device.mac) ? device.mac : '',
    },
    show: { ...SHOW_DEFAULTS, ...showSaved },
    sensitivity,
    count: isInt(saved.count, 1, MAX_LEDS) ? saved.count : 30,
    previewStrip: cleanPreviewStrip(saved.previewStrip),
    segments: cleanSegments(saved.segments, MAX_LEDS),
    typeId: typeof saved.typeId === 'string' ? saved.typeId : 'ws2812b',
    output: saved.output === true,
    genreLookup: saved.genreLookup !== false,
    lyricsLookup: saved.lyricsLookup !== false,
    lyricsFallback: saved.lyricsFallback !== false,
    coverSource: ['itunesonly', 'coverart', 'player'].includes(saved.coverSource) ? saved.coverSource : 'youtube',
    phoneOn: saved.phoneOn === true,
    coverOnline: ['itunesonly', 'coverart'].includes(saved.coverOnline) ? saved.coverOnline : 'youtube',
    lyricsShift: isInt(saved.lyricsShift, -SHIFT_MAX_MS, SHIFT_MAX_MS) ? saved.lyricsShift : 0,
    lyricsScript: ['native', 'roman'].includes(saved.lyricsScript) ? saved.lyricsScript : 'any',
    delay: {
      on: saved.delay?.on === true,
      seconds: Number.isFinite(saved.delay?.seconds) && saved.delay.seconds >= DELAY_RANGE.min && saved.delay.seconds <= DELAY_RANGE.max ? saved.delay.seconds : DELAY_DEFAULT,
    },
    timing: {
      live: validTiming(saved.timing?.live) ? clampTiming('live', saved.timing.live) : 0,
      delayed: validTiming(saved.timing?.delayed) ? saved.timing.delayed : 0,
    },
    teachSongs: saved.teachSongs === true,
    systemSliders: cleanShape(saved.systemSliders),
    airplay: {
      on: saved.airplay?.on === true,
      name: typeof saved.airplay?.name === 'string' && /^[\w .'-]{1,40}$/.test(saved.airplay.name) ? saved.airplay.name : 'Light show',
    },
    speakers: cleanSpeakers(saved.speakers),
    volume: isInt(saved.volume, 0, 100) ? saved.volume : 100,
    speakerPresets: cleanPresets(saved.speakerPresets),
    phonePin: saved.phonePin === true,
    setup: {
      done: saved.setup?.done === true,
      answered: Array.isArray(saved.setup?.answered) ? ANSWER_IDS.filter((id) => saved.setup.answered.includes(id)) : [],
      speakerKind: Object.hasOwn(SPEAKER_KINDS, saved.setup?.speakerKind) ? saved.setup.speakerKind : '',
    },
    powerLimit: isInt(saved.powerLimit, POWER_LIMIT_RANGE.min, POWER_LIMIT_RANGE.max) ? saved.powerLimit : 0,
  };

  let timer = null;
  const write = () => {
    clearTimeout(timer);
    timer = null;
    if (!writable) return;
    try {
      mkdirSync(dirname(file), { recursive: true });
      const temp = `${file}.tmp`;
      writeFileSync(temp, JSON.stringify(data, null, 2));
      renameSync(temp, file);
    } catch (err) {
      log(`Could not save settings: ${err.message}`);
    }
  };
  return {
    data,
    // No settings file yet: this is the first run, so the page opens the guided setup by itself.
    fresh: !damaged && Object.keys(saved).length === 0,
    save() {
      timer ??= setTimeout(write, delayMs);
    },
    flush() {
      if (timer) write();
    },
  };
}
