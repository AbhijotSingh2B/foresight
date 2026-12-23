import { Palette, THEMES } from '../themes.js';
import { FPS } from './helpers.js';

// Synthetic songs for the effect tests: levels and events that follow a beat grid, no audio.
// kick/hat/note: { every, offset } in beats (every 0 = none). levels: resting bass/mid/high.
export const SONGS = {
  driving: { bpm: 128, moment: 'groove', kick: { every: 1 }, hat: { every: 0.5 }, levels: { bass: 0.75, mid: 0.45, high: 0.6 }, pump: 0.3 },
  fastDriving: { bpm: 174, moment: 'groove', kick: { every: 1 }, hat: { every: 0.5 }, levels: { bass: 0.8, mid: 0.4, high: 0.6 }, pump: 0.3 },
  slowGroove: { bpm: 82, moment: 'groove', kick: { every: 2 }, hat: { every: 2, offset: 1 }, levels: { bass: 0.55, mid: 0.7, high: 0.2 }, pump: 0.2 },
  brightHats: { bpm: 100, moment: 'groove', kick: { every: 4 }, hat: { every: 0.25 }, levels: { bass: 0.3, mid: 0.35, high: 0.8 }, pump: 0.1 },
  piano: { bpm: 72, moment: 'calm', kick: { every: 0 }, hat: { every: 0 }, note: { every: 0.75 }, levels: { bass: 0.15, mid: 0.7, high: 0.3 }, pump: 0 },
  bassHeavy: { bpm: 140, moment: 'groove', kick: { every: 1 }, hat: { every: 4, offset: 2 }, levels: { bass: 0.95, mid: 0.2, high: 0.15 }, pump: 0.2 },
  // Soft R&B at 102 BPM: soft kicks on 1 and 3, a pad that swells over 4 bars, a vocal-like mid line, almost no hits.
  softRnB: { bpm: 102, moment: 'groove', kick: { every: 2 }, kickStrength: 0.35, hat: { every: 1, offset: 0.5 }, levels: { bass: 0.35, mid: 0.5, high: 0.25 }, pump: 0.08, sway: { bass: 0.1, mid: 0.25, high: 0.1, beats: 6 } },
  // A soft repetitive loop: the same quiet bar again and again.
  softLoop: { bpm: 88, moment: 'groove', kick: { every: 1 }, kickStrength: 0.4, hat: { every: 0.5 }, levels: { bass: 0.3, mid: 0.3, high: 0.25 }, pump: 0.1, sway: { bass: 0.05, mid: 0.08, high: 0.05, beats: 4 } },
  silence: { bpm: 120, moment: 'silence', kick: { every: 0 }, hat: { every: 0 }, levels: { bass: 0, mid: 0, high: 0 }, pump: 0 },
};

export function makeCtx(n = 30) {
  const pal = new Palette();
  pal.setColors(THEMES[0].colors);
  const pos = Float32Array.from({ length: n }, (_, i) => (n > 1 ? i / (n - 1) : 0.5));
  return {
    t: 0, dt: 1 / FPS, n, pos, dist: pos.map((p) => Math.abs(p - 0.5) * 2), energy: 0.6, beat: 0, beatPhase: 0, period: 0.5,
    levels: { bass: 0, low: 0, mid: 0, high: 0, air: 0 }, build: 0, pal,
  };
}

// Plays a song through a Director and returns one frame per step: { t, out, effect, mean }.
// `shape(frame)` may change the music on the fly: { levels, beatShift, silent, extraEvents }.
export function playSong(director, song, seconds, { n = 30, from = 0, setting = 'auto', moment = song.moment, tweak } = {}) {
  const c = makeCtx(n);
  director.resize(n);
  const out = new Float32Array(n * 3);
  const period = 60 / song.bpm;
  const frames = [];
  const steps = Math.round(seconds * FPS);
  let lastBeat = null;
  for (let f = 0; f < steps; f++) {
    const t = from + f / FPS;
    const t0 = t - 1 / FPS;
    const adj = tweak ? tweak(f, t) : {};
    const beat = t / period + (adj.beatShift ?? 0);
    const beat0 = lastBeat ?? (t0 / period + (adj.beatShift ?? 0));
    lastBeat = beat;
    c.t = t;
    c.dt = 1 / FPS;
    c.period = period;
    c.beat = beat;
    c.beatPhase = beat - Math.floor(beat);
    const base0 = adj.levels ?? song.levels;
    const sw = song.sway;
    const wob = sw ? Math.sin((2 * Math.PI * beat) / sw.beats) : 0;
    const base = sw ? { bass: base0.bass + sw.bass * Math.sin((2 * Math.PI * beat) / 16), mid: base0.mid + sw.mid * wob, high: base0.high + sw.high * Math.sin((2 * Math.PI * beat) / 3.5) } : base0;
    const pump = song.pump * Math.exp(-c.beatPhase * 4);
    const quiet = adj.silent ? 0 : 1;
    c.levels.bass = Math.min(1, (base.bass + pump) * quiet);
    c.levels.mid = Math.min(1, base.mid * quiet);
    c.levels.high = Math.min(1, base.high * quiet * (1 - 0.3 * c.beatPhase));
    c.levels.low = c.levels.bass * 0.8;
    c.levels.air = c.levels.high * 0.5;
    const crossed = (spec) => {
      if (!spec || !spec.every) return false;
      const k = (b) => Math.floor((b - (spec.offset ?? 0)) / spec.every + 1e-9);
      return k(beat) !== k(beat0);
    };
    const events = [];
    if (!adj.silent) {
      if (crossed(song.kick)) events.push({ type: 'kick', time: t, strength: song.kickStrength ?? 0.9 });
      if (crossed(song.hat)) events.push({ type: 'hat', time: t, strength: 0.7 });
      if (crossed(song.note)) events.push({ type: 'note', time: t, pitch: ((Math.floor(beat / song.note.every) * 0.37) % 1), strength: 0.8 });
    }
    for (const e of adj.events ?? []) events.push(e);
    for (const e of events) director.event(e, c);
    director.render(out, c, setting, moment);
    let sum = 0;
    for (let i = 0; i < n * 3; i++) sum += out[i];
    frames.push({ t, out: Float32Array.from(out), effect: director.current, mean: sum / (n * 3), beat });
  }
  return frames;
}
