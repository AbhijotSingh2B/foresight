import { formatAmps } from './format.js';

const MOMENT_WORDS = {
  silence: 'Silence',
  calm: 'Calm',
  groove: 'Groove',
  build: 'Building up',
  drop: 'Drop',
};

export const momentText = (state) => MOMENT_WORDS[state.moment] ?? '--';

export function bpmText(state) {
  const bpm = Number(state.bpm);
  if (!bpm) return { value: '--', note: 'Listening' };
  return { value: String(Math.round(bpm)), note: state.locked ? 'Locked' : 'Estimating' };
}

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

export function songText(state) {
  const song = state.song;
  if (!song) return { title: 'Nothing playing', artist: 'Play something, or connect your iPhone by AirPlay.', album: '', source: '', learning: state.refining ? 'Studying the last song' : '' };
  const drops = Array.isArray(song.drops) ? song.drops.length : Number(song.drops) || 0;
  let learning;
  if (state.refining) learning = 'Studying the last song';
  else if (song.clip) learning = 'Too short to learn';
  else if (song.mapped) learning = drops ? `Song learned, ${plural(drops, 'drop')}` : 'Song learned';
  else if (song.known) learning = drops ? `Remembers ${plural(drops, 'drop')}` : 'Remembers this song';
  else learning = 'New song, learning it now';
  const artist = [song.artist, song.playing === false ? 'paused' : ''].filter(Boolean).join(' · ');
  const album = typeof song.album === 'string' ? song.album : '';
  const source = song.source === 'airplay' ? 'AirPlay' : '';
  return { title: song.title || 'Unknown title', artist, album, source, learning };
}

/** True when the show is sending but the ESP32 isn't taking it: WLED's live override is on, or it isn't receiving DDP. */
export function ddpLost(wled) {
  return Boolean(wled?.connected && wled.output && (wled.override || !wled.live));
}

export function espText(wled) {
  if (!wled) return '--';
  if (!wled.connected) return 'Not found';
  const parts = ['Connected', wled.output ? 'sending' : 'not sending'];
  if (wled.count) parts.push(`${wled.count} LEDs`);
  if (wled.fps) parts.push(`${Math.round(wled.fps)} fps`);
  return parts.join(' · ');
}

export function soundText(audio) {
  if (!audio) return '--';
  if (audio.ok) return audio.device ? `Hearing ${audio.device}` : 'Hearing the PC';
  return audio.message || 'No PC sound';
}

export function currentText(sim) {
  if (!sim) return { value: '--', note: '' };
  const limited = Number(sim.limited) || 0;
  const note = limited > 0.02 ? `Power limit: dimmed ${Math.round(limited * 100)}%` : '';
  return { value: formatAmps(sim.milliamps), note };
}

export function problems(connection, state) {
  if (connection === 'connecting') return [{ id: 'server', level: 'info', text: 'Connecting to the server.' }];
  if (connection === 'lost') return [{ id: 'server', level: 'error', text: 'Lost connection to the server. Reconnecting.' }];
  const list = [];
  if (state?.audio && !state.audio.ok) {
    list.push({ id: 'audio', level: 'warn', text: `No PC sound. ${state.audio.message || 'Check the output device.'}` });
  }
  if (state?.wled && !state.wled.connected) {
    list.push({ id: 'esp', level: 'warn', text: 'ESP32 not found, still looking. The simulated strip keeps working.' });
  }
  return list;
}

// Beat flash level 0..1, advanced from the last state message because state arrives only 10 times a second.
// `bar` is the beat within the bar (0 to 3), or -1 when unknown.
export function beatPulse(state, receivedAt, now) {
  if (!state) return { level: 0, accent: false, bar: -1 };
  if (typeof state.beat !== 'number') return { level: state.beat ? 1 : 0, accent: false, bar: -1 };
  const bpm = Number(state.bpm);
  if (!bpm) return { level: 0, accent: false, bar: -1 };
  const elapsed = Math.min(0.5, Math.max(0, (now - receivedAt) / 1000));
  const beat = state.beat + (elapsed * bpm) / 60;
  const fraction = beat - Math.floor(beat);
  const bar = ((Math.floor(beat) % 4) + 4) % 4;
  return { level: (1 - fraction) ** 4, accent: bar === 0, bar };
}

// The short line in the header: how the page and the ESP32 are doing.
export function connectionText(connection, state) {
  if (connection === 'connecting') return { text: 'Connecting', level: 'info' };
  if (connection === 'lost') return { text: 'Connection lost', level: 'error' };
  const wled = state?.wled;
  if (!wled) return { text: 'Connected', level: 'info' };
  if (!wled.connected) return { text: 'ESP32 not found', level: 'warn' };
  return wled.output ? { text: 'ESP32 connected', level: 'ok' } : { text: 'ESP32 paused, not sending', level: 'warn' };
}

export function delayText(delay) {
  if (!delay) return '';
  const seconds = Number(delay.seconds);
  const shown = Number.isFinite(seconds) ? `${seconds.toFixed(1)} s` : '';
  if (delay.problem) return '';
  if (!delay.on) return 'Off. The sound and the lights play together.';
  if (!delay.ready) return 'Getting ready.';
  if (!delay.active) return 'Waiting for sound.';
  const route = [delay.input && `from ${delay.input}`, delay.output && `to ${delay.output}`].filter(Boolean).join(' ');
  return `Sound delayed by ${shown}${route ? `, ${route}` : ''}.`;
}

// The small top-bar indicator: null when Delayed mode is off, else { level, text, title }.
export function delayIndicator(delay) {
  if (!delay || typeof delay !== 'object' || !delay.on) return null;
  if (delay.problem) return { level: 'error', text: 'Delay problem', title: String(delay.problem) };
  const seconds = Number(delay.seconds);
  if (!delay.ready || !(Number(delay.active) > 0)) return { level: 'warn', text: 'Filling\u2026', title: 'The delay line is filling' };
  const shown = Number.isFinite(seconds) ? `${seconds.toFixed(1)} s` : '';
  return { level: 'ok', text: `Delayed ${shown}`.trim(), title: delayText(delay) };
}

// The AirPlay card's status line: off, starting, ready, playing from <device>, or what went wrong.
export function airplayText(info) {
  if (!info || typeof info !== 'object') return '';
  if (info.status === 'missing') return `Not installed. Expected at ${info.exe}`;
  if (!info.on || info.status === 'off') return 'Off.';
  if (info.status === 'starting') return 'Starting.';
  if (info.status === 'playing') return info.device ? `Playing from ${info.device}.` : 'Playing.';
  if (info.status === 'error') return 'Not running.';
  return `Ready. Look for ${info.name} in AirPlay on your iPhone.`;
}
