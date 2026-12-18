import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { Show } from '../../show/index.js';
import { FakeAnalyser, makeLeds, makeStore } from './fakes.js';

/** A real Show wrapped so every rendered frame is kept. */
export function recordingShow(frames, times, nows) {
  return class extends Show {
    render(time, music) {
      const frame = super.render(time, music);
      frames.push(Float32Array.from(frame.rgb));
      times?.push(time);
      nows?.push(FakeAnalyser.instances.at(-1).time);
      return frame;
    }
  };
}

/** A scripted song: kicks every 0.5 s, a build, a drop at 4 s, groove, a second drop at 9 s. */
export function script(analyser, seconds) {
  const bar = Math.floor(seconds * 2);
  const kick = (seconds * 2) % 1 < 0.15 ? 1 : 0.2;
  const build = seconds >= 2 && seconds < 4 ? (seconds - 2) / 2 : 0;
  const drop = (seconds >= 4 && seconds < 7) || seconds >= 9;
  analyser.levels = { bass: drop ? kick : 0.3 * kick, low: 0.4, mid: drop ? 0.8 : 0.3, high: 0.2 + 0.2 * build, air: 0.1 };
  analyser.build = build;
  analyser.moment = drop ? 'drop' : build > 0 ? 'build' : bar > 12 ? 'groove' : 'calm';
}

export function digest(frames) {
  const h = createHash('sha1');
  for (const f of frames) h.update(Buffer.from(f.buffer, f.byteOffset, f.byteLength));
  return h.digest('hex');
}

/** Runs the scripted song for `total` seconds on a fake clock and returns what the show drew. */
export function runSong({ LoopClass, total = 12, delay = null, hook = null, events = {}, store = {}, extra = {} }) {
  FakeAnalyser.instances.length = 0;
  FakeAnalyser.queuedEvents.length = 0;
  const frames = [];
  const times = [];
  const nows = [];
  const time = { t: 1000, wall: 1_000_000 };
  const audio = new EventEmitter();
  audio.start = () => {};
  audio.stop = () => {};
  audio.delays = [];
  audio.setDelay = (d) => audio.delays.push(d);
  const loop = new LoopClass({
    Analyser: FakeAnalyser, Show: recordingShow(frames, times, nows), leds: makeLeds(), store: makeStore(store), audio,
    now: () => time.t, wall: () => time.wall, log: () => {}, ...extra,
  });
  loop.start();
  const chunk = new Float32Array(480);
  const analyser = () => FakeAnalyser.instances.at(-1);
  const ctx = { loop, audio, time, frames, times, nows, analyser, seconds: 0 };
  for (let i = 0; i < total * 100; i++) {
    ctx.seconds = i / 100;
    const e = events[i];
    if (e) FakeAnalyser.queuedEvents.push(...e);
    script(analyser(), ctx.seconds);
    hook?.(ctx, i);
    time.t += 10;
    time.wall += 10;
    audio.emit('samples', chunk);
  }
  loop.stop();
  return ctx;
}
