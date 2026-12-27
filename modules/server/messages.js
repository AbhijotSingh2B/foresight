import { DELAY_RANGE, TIMING_MODES, validTiming } from './lookahead.js';
import { POWER_LIMIT_RANGE } from './power.js';
import { cleanSpeakers, validSpeakerList } from './speakers.js';
import { validPreviewStrip } from './preview-strip.js';
import { cleanSegments, validSegments } from '../layout/index.js';
import { MAX_LEDS, SHIFT_MAX_MS } from './settings.js';
import { ANSWER_IDS, SPEAKER_KINDS } from './setup-checks.js';
import { SERVICE_ACTIONS, SERVICE_IDS } from './services.js';

export const MAX_MESSAGE_BYTES = 4096;

const HOLD_PADS = ['strobe', 'blackout'];
const PADS = [...HOLD_PADS, 'burst', 'drop'];
/** The strip pictures a page can ask for (planned, on the strip, real ESP32, LedFx) and how many a second. */
export const PREVIEW_VIEWS = [1, 2, 3, 4];
export const PREVIEW_RATES = [0, 10, 40];
const STROBE_MODES = ['off', 'soft', 'full'];
const LYRIC_SCRIPTS = ['any', 'native', 'roman'];
const NAME = /^[\w .-]{1,40}$/;
const IPV4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;
const isHost = (v) => typeof v === 'string' && IPV4.test(v) && v.split('.').every((n) => Number(n) <= 255);

const unit = (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1;
const name = (v) => typeof v === 'string' && NAME.test(v);

const SETTING_CHECKS = {
  theme: name,
  effect: name,
  brightness: unit,
  energy: unit,
  strobePower: unit,
  sensitivity: unit,
  strobePattern: name,
  strobeShape: name,
  strobeSteps: (v) => typeof v === 'string' && /^[x.]{16}$/.test(v),
  strobeMode: (v) => STROBE_MODES.includes(v),
  autoStrobe: (v) => typeof v === 'boolean',
};

const isPlain = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Keeps only known settings with valid values. */
export function sanitiseSettings(input) {
  const out = {};
  if (!isPlain(input)) return out;
  for (const key of Object.keys(input)) {
    if (Object.hasOwn(SETTING_CHECKS, key) && SETTING_CHECKS[key](input[key])) out[key] = input[key];
  }
  return out;
}

/** Returns a clean message object, or null when the message should be ignored. */
export function parseMessage(data, ledTypes) {
  const text = Buffer.isBuffer(data) ? data.toString('utf8') : String(data);
  if (Buffer.byteLength(text) > MAX_MESSAGE_BYTES) return null;
  let msg;
  try {
    msg = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isPlain(msg)) return null;
  switch (msg.type) {
    case 'set': {
      if (!isPlain(msg.settings)) return null;
      const keys = Object.keys(msg.settings);
      const settings = sanitiseSettings(msg.settings);
      if (keys.length === 0 || Object.keys(settings).length !== keys.length) return null;
      return { type: 'set', settings };
    }
    case 'pad':
      if (!PADS.includes(msg.pad)) return null;
      if (HOLD_PADS.includes(msg.pad)) {
        return typeof msg.on === 'boolean' ? { type: 'pad', pad: msg.pad, on: msg.on } : null;
      }
      return { type: 'pad', pad: msg.pad, on: true };
    case 'tap':
    case 'notDrop':
    case 'reconnectDdp':
    case 'setupScan':
    case 'setupRecheck':
    case 'setupShortcuts':
    case 'segmentsRead':
      return { type: msg.type };
    case 'sim':
      if (msg.typeId === null || (typeof msg.typeId === 'string' && Object.hasOwn(ledTypes, msg.typeId))) {
        return { type: 'sim', typeId: msg.typeId };
      }
      return null;
    case 'previewStrip':
      return validPreviewStrip(msg.perMetre, msg.metres) ? { type: 'previewStrip', perMetre: msg.perMetre, metres: msg.metres } : null;
    case 'segments':
      return validSegments(msg.list, MAX_LEDS) ? { type: 'segments', list: cleanSegments(msg.list, MAX_LEDS) } : null;
    case 'preview': {
      const { views, fps } = msg;
      const fits = Array.isArray(views) && views.length <= PREVIEW_VIEWS.length && views.every((view) => PREVIEW_VIEWS.includes(view));
      return fits && PREVIEW_RATES.includes(fps) ? { type: 'preview', views: [...views], fps } : null;
    }
    case 'powerLimit': {
      const { milliamps } = msg;
      const fits = Number.isInteger(milliamps) && milliamps >= POWER_LIMIT_RANGE.min && milliamps <= POWER_LIMIT_RANGE.max;
      return milliamps === 0 || fits ? { type: 'powerLimit', milliamps } : null;
    }
    case 'delay': {
      const { on, seconds } = msg;
      const fits = typeof seconds === 'number' && Number.isFinite(seconds) && seconds >= DELAY_RANGE.min && seconds <= DELAY_RANGE.max;
      return typeof on === 'boolean' && fits ? { type: 'delay', on, seconds } : null;
    }
    case 'volume':
      return Number.isInteger(msg.level) && msg.level >= 0 && msg.level <= 100 ? { type: 'volume', level: msg.level } : null;
    case 'timing':
      return TIMING_MODES.includes(msg.mode) && validTiming(msg.ms) ? { type: 'timing', mode: msg.mode, ms: msg.ms } : null;
    case 'ping':
      return typeof msg.t === 'number' && Number.isFinite(msg.t) ? { type: 'ping', t: msg.t } : null;
    case 'slider': {
      const { system, id, value } = msg;
      return name(system) && name(id) && typeof value === 'number' && Number.isFinite(value) ? { type: 'slider', system, id, value } : null;
    }
    case 'media': {
      if (msg.action === 'seek') {
        const { seconds } = msg;
        return typeof seconds === 'number' && Number.isFinite(seconds) && seconds >= 0 && seconds <= 86400 ? { type: 'media', action: 'seek', seconds } : null;
      }
      return ['toggle', 'back', 'next', 'cover'].includes(msg.action) ? { type: 'media', action: msg.action } : null;
    }
    case 'speakers':
      return validSpeakerList(msg.list) ? { type: 'speakers', list: cleanSpeakers(msg.list) } : null;
    case 'speakerPreset': {
      const ok = typeof msg.name === 'string' && msg.name.trim().length > 0 && msg.name.length <= 200;
      return ok && ['save', 'forget'].includes(msg.action) ? { type: 'speakerPreset', action: msg.action, name: msg.name } : null;
    }
    case 'service':
      return SERVICE_IDS.includes(msg.id) && SERVICE_ACTIONS.includes(msg.action) ? { type: 'service', id: msg.id, action: msg.action } : null;
    case 'setupUse':
      return isHost(msg.host) ? { type: 'setupUse', host: msg.host } : null;
    case 'setupAnswer':
      return ANSWER_IDS.includes(msg.id) ? { type: 'setupAnswer', id: msg.id } : null;
    case 'setupSpeaker':
      return typeof msg.kind === 'string' && Object.hasOwn(SPEAKER_KINDS, msg.kind) ? { type: 'setupSpeaker', kind: msg.kind } : null;
    case 'system':
      return name(msg.id) ? { type: 'system', id: msg.id } : null;
    case 'coverSource':
      return ['youtube', 'itunesonly', 'coverart', 'player'].includes(msg.source) ? { type: 'coverSource', source: msg.source } : null;
    case 'lyricsScript':
      return LYRIC_SCRIPTS.includes(msg.script) ? { type: 'lyricsScript', script: msg.script } : null;
    case 'lyricsShift': {
      const ok = ['all', 'song'].includes(msg.scope) && Number.isInteger(msg.ms) && Math.abs(msg.ms) <= SHIFT_MAX_MS;
      return ok ? { type: 'lyricsShift', scope: msg.scope, ms: msg.ms } : null;
    }
    case 'remember':
    case 'genreLookup':
    case 'lyricsLookup':
    case 'lyricsFallback':
    case 'lyricsTiming':
    case 'teachSongs':
    case 'output':
    case 'syncCheck':
    case 'watch':
    case 'phone':
    case 'airplay':
    case 'setupDone':
    case 'phonePin':
      return typeof msg.on === 'boolean' ? { type: msg.type, on: msg.on } : null;
    default:
      return null;
  }
}
