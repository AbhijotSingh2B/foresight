import flow from '../systems/flow/index.js';
import { FPS, fakeMusic, flashTimes, rgbMean } from './helpers.js';

export { flow };
export const make = (settings = {}, count = 32, limiter, sliders) => flow.create({ count, limiter, sliders, settings: { theme: 'sunset', brightness: 1, energy: 0.6, ...settings } });
// Flow with no idle sparkles, for tests of the wash alone.
export const still = (settings = {}, count = 32, limiter) => make(settings, count, limiter, { sparkle: 0 });

// A song with phrases: loudness swells over about 6 s, a bass pulse on every beat, and a drop every 20 s.
export function songMusic(t, { bpm = 100, locked = true, vocals, drops = true } = {}) {
  const phrase = 0.5 + 0.35 * Math.sin((2 * Math.PI * t) / 6);
  const pulse = Math.exp(-(((t * bpm) / 60) % 1) * 6);
  const dropped = drops && t % 20 >= 0 && t % 20 < 6 && t > 15;
  const music = fakeMusic({
    bpm,
    moment: dropped ? 'drop' : phrase < 0.3 ? 'calm' : 'groove',
    levels: { bass: phrase * 0.6 + 0.3 * pulse, low: phrase * 0.7, mid: phrase * 0.6, high: 0.2, air: 0.1 },
  });
  if (!locked) music.tempo.locked = false;
  if (vocals !== undefined) music.vocals = vocals;
  return music;
}

export function run(show, seconds, { music = songMusic, from = 0, dropEvery = 20, pads } = {}) {
  const frames = [];
  for (let f = Math.round(from * FPS); f <= seconds * FPS; f++) {
    const t = f / FPS;
    if (dropEvery && t > 15 && Math.abs((t % dropEvery) - 0) < 0.5 / FPS) show.event({ type: 'drop', time: t, strength: 0.9 });
    pads?.(show, t);
    const frame = show.render(t, music(t));
    frames.push({ t, frame, mean: rgbMean(frame.rgb) });
  }
  return frames;
}

export const countFlashes = (frames, pick) => flashTimes(frames.map((f) => f.t), frames.map(pick)).length;
