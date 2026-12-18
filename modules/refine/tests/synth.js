const HOP = 512 / 48000;
const WINDOW = 1024 / 48000;
const SAMPLES_PER_WINDOW = 12;

export function seeded(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const KICK_KINDS = { groove: 0.5, drop: 0.9 };

/**
 * A song as listen-style frames. sections: [kind, bars, { power }] with kind
 * groove | drop | calm | breakdown | build | silence | hit (one kick, then quiet).
 * Frames carry the true time of a kick onset at start + beat * k, so tests know where drops are.
 */
// Building a song costs more than refining it, and many tests ask for the same one, so songs without a custom gain are made once per file.
// Tests only read a song's frames (play() copies each one), so sharing is safe.
const made = new Map();
export function makeSong(options) {
  if (options.gain) return buildSong(options);
  const key = JSON.stringify(options);
  if (!made.has(key)) made.set(key, buildSong(options));
  return made.get(key);
}

function buildSong({ bpm = 128, sections, lead = 0, seed = 7, gain = () => 1 }) {
  const beat = 60 / bpm;
  const random = seeded(seed);
  const plan = [];
  let cursor = lead;
  for (const [kind, bars, options = {}] of sections) {
    const length = kind === 'hit' ? beat : bars * 4 * beat;
    plan.push({ kind, start: cursor, end: cursor + length, power: options.power ?? 1 });
    cursor += length;
  }
  const duration = cursor;
  const dropTimes = plan.filter((p) => p.kind === 'drop').map((p) => p.start);

  const sectionAt = (t) => plan.find((p) => t >= p.start && t < p.end) || null;
  const kickAmp = (p) => (p.kind === 'hit' ? 0.9 : KICK_KINDS[p.kind] * p.power);

  function bands(t) {
    const p = sectionAt(t);
    const out = { bass: 0.002, low: 0.002, mid: 0.002, high: 0.001, air: 0.0005 };
    if (!p || p.kind === 'silence') return { bass: 1e-5, low: 1e-5, mid: 1e-5, high: 1e-5, air: 1e-5 };
    const progress = (t - p.start) / (p.end - p.start);
    if (p.kind === 'calm' || p.kind === 'hit') Object.assign(out, { mid: 0.05, low: 0.02, high: 0.01 });
    if (p.kind === 'breakdown') Object.assign(out, { mid: 0.08, low: 0.02, high: 0.012 });
    if (p.kind === 'build') Object.assign(out, { mid: 0.05 + 0.25 * progress, low: 0.02, high: 0.01 + 0.2 * progress, air: 0.01 + 0.1 * progress });
    if (p.kind === 'groove' || p.kind === 'drop') {
      const power = p.kind === 'drop' ? p.power : 1;
      Object.assign(out, { bass: 0.04 * power, mid: (p.kind === 'drop' ? 0.2 : 0.1) * power, low: 0.03 * power, high: 0.03 * power, air: 0.01 });
    }
    for (const section of new Set([p, sectionAt(t - 1)].filter(Boolean))) {
      if (!(section.kind in KICK_KINDS || section.kind === 'hit')) continue;
      const last = section.kind === 'hit' ? 0 : Math.round((section.end - section.start) / beat) - 1;
      const newest = Math.min(last, Math.floor((t - section.start) / beat));
      for (let k = newest; k >= 0 && k > newest - 6; k--) {
        const dt = t - (section.start + k * beat);
        if (dt < 0 || dt > 0.6) continue;
        const env = (1 - Math.exp(-dt / 0.003)) * Math.exp(-dt / 0.1) * kickAmp(section);
        out.bass += env;
        out.low += 0.3 * env;
      }
    }
    if (p.kind === 'groove' || p.kind === 'drop') {
      const phase = ((t - p.start) % beat + beat) % beat;
      const offbeat = (phase - beat / 2 + beat) % beat;
      out.high += 0.05 * Math.exp(-offbeat / 0.03) * (p.kind === 'drop' ? p.power : 1);
      const beatNumber = Math.floor((t - p.start) / beat);
      if (beatNumber % 2 === 1) out.mid += 0.15 * Math.exp(-phase / 0.05);
    }
    return out;
  }

  function frameAt(time, previous) {
    const level = {};
    for (let i = 0; i < SAMPLES_PER_WINDOW; i++) {
      const sample = bands(time - WINDOW + ((i + 0.5) * WINDOW) / SAMPLES_PER_WINDOW);
      for (const name in sample) level[name] = (level[name] || 0) + sample[name] ** 2 / SAMPLES_PER_WINDOW;
    }
    const g = gain(time);
    const frame = { time };
    let total = 0;
    for (const name of ['bass', 'low', 'mid', 'high', 'air']) {
      frame[name] = Math.sqrt(level[name]) * g * (1 + 0.04 * (random() - 0.5));
      total += frame[name] ** 2;
    }
    frame.loud = Math.sqrt(total);
    frame.kick = previous ? Math.max(0, frame.bass - previous.bass) : 0;
    frame.onset = previous ? Math.max(0, frame.loud - previous.loud) + frame.kick : 0;
    return frame;
  }

  const frames = [];
  const count = Math.floor(duration / HOP);
  for (let i = 0; i < count; i++) frames.push(frameAt((i + 1) * HOP, frames[i - 1]));
  return { frames, duration, dropTimes, beat, lead, plan };
}

/** Feeds frames into a recorder, choosing each frame's reported song position. */
export function play(recorder, frames, { from = 0, to = Infinity, audioShift = 0, position }) {
  for (const frame of frames) {
    if (frame.time < from || frame.time >= to) continue;
    recorder.add({ ...frame, time: frame.time + audioShift }, position(frame.time));
  }
}
