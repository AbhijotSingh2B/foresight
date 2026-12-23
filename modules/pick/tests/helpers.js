import { Picker } from '../picker.js';

// 16-step bars: positions of each drum.
export const KITS = {
  house: { kick: [0, 4, 8, 12], snare: [4, 12], hat: [2, 6, 10, 14] },
  afro: { kick: [0, 4, 8, 12], snare: [3, 7, 10, 14], hat: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15] },
  dhol: { kick: [0, 3, 6, 8, 11, 14], snare: [4, 12], hat: [0, 2, 4, 6, 8, 10, 12, 14] },
  dnb: { kick: [0, 10], snare: [4, 12], hat: [0, 2, 4, 6, 8, 10, 12, 14] },
  dubstep: { kick: [0, 6, 10], snare: [8], hat: [] },
  pop: { kick: [0, 6, 10], snare: [4, 12], hat: [0, 2, 4, 6, 8, 10, 12, 14] },
  rock: { kick: [0, 8], snare: [4, 12], hat: [0, 2, 4, 6, 8, 10, 12, 14] },
  slowtrap: { kick: [0, 7, 10], snare: [8], hat: [0, 2, 4, 6, 8, 10, 12, 14] },
  softgroove: { kick: [0, 10], snare: [4, 12], hat: [] },
  ballad: { kick: [0, 8], snare: [], hat: [] },
  none: { kick: [], snare: [], hat: [] },
};

// Fake music for a picker: call run() for stretches of time.
export class Sim {
  constructor(picker = new Picker(), { bpm = 120, kit = 'house', lockAfter = 4, soft = false } = {}) {
    this.soft = soft;
    this.picker = picker;
    this.t = 100;
    this.start = this.t;
    this.bpm = bpm;
    this.kit = kit;
    this.lockAfter = lockAfter;
    this.step16 = -1;
    this.log = [];
    this.rng = 7;
  }

  random() {
    this.rng = (this.rng * 1664525 + 1013904223) >>> 0;
    return this.rng / 2 ** 32;
  }

  hit(type) {
    const base = this.soft ? 0.12 + this.random() * 0.2 : 0.55 + this.random() * 0.4;
    return type === 'hat' ? base * 0.7 : base;
  }

  events(period) {
    const k = KITS[this.kit] ?? KITS.none;
    const n = Math.floor((this.t - this.start) / (period / 4));
    if (n === this.step16) return;
    this.step16 = n;
    const at = n % 16;
    for (const type of ['kick', 'snare', 'hat']) {
      if (k[type].includes(at)) this.picker.hear({ type, time: this.t, strength: this.hit(type) });
    }
  }

  // opts: bpm, kit, moment, build, strobing, dropIn, vocals, energy, hits (false: no drum events), paused
  run(seconds, opts = {}) {
    Object.assign(this, { bpm: opts.bpm ?? this.bpm, kit: opts.kit ?? this.kit });
    const period = 60 / this.bpm;
    const moment = opts.moment ?? 'groove';
    let last;
    for (let i = 0; i < seconds * 20; i++) {
      this.t += 0.05;
      if (opts.hits !== false && moment !== 'silence') this.events(period);
      if (opts.drop) { this.picker.hear({ type: 'drop', time: this.t, strength: 1 }); opts = { ...opts, drop: false }; }
      last = this.picker.update({
        time: this.t, beat: (this.t - this.start) / period, period, bpm: this.bpm, moment,
        build: opts.build ?? (moment === 'build' ? 0.8 : 0), locked: this.t - this.start >= this.lockAfter,
        levels: { bass: 0.5, low: 0.5, mid: 0.4, high: 0.3, air: 0.2 },
        vocals: opts.vocals, energy: opts.energy, dropIn: opts.dropIn ?? null, strobing: opts.strobing ?? false,
      });
      this.log.push({ t: this.t, moment, strobing: opts.strobing ?? false, build: opts.build ?? 0, dropIn: opts.dropIn ?? null, ...last });
    }
    return last;
  }

  // Builds and drops every 'every' seconds on top of a groove.
  show(seconds, { every = 32, ...opts } = {}) {
    let last;
    for (let s = 0; s < seconds; s += every) {
      last = this.run(every * 0.6, opts);
      last = this.run(every * 0.25, { ...opts, moment: 'build', build: 0.9 });
      last = this.run(every * 0.15, { ...opts, moment: 'drop', drop: true, build: 0 });
    }
    return last;
  }
}

export const tags = (...pairs) => pairs.map(([name, count]) => ({ name, count }));

// Plays a described song ({ artist, song, bpm, kit, mood, builds, miss, jitter, ... }) through a new picker.
export function playSong(s, { genres = true } = {}) {
  const sim = new Sim(new Picker(), { bpm: s.bpm, kit: s.kit, soft: s.soft, lockAfter: s.lockAfter });
  if (s.miss || s.jitter) {
    // The kick detector misses some kicks and places others a little early or late.
    const hear = sim.picker.hear.bind(sim.picker);
    sim.picker.hear = (e) => {
      if (e.type !== 'kick') return hear(e);
      if (sim.random() < (s.miss ?? 0)) return undefined;
      return hear({ ...e, time: e.time + (sim.random() - 0.5) * 2 * (s.jitter ?? 0) });
    };
  }
  if (genres) sim.picker.setGenres({ artist: s.artist, song: s.song });
  const opts = { bpm: s.bpm, vocals: s.vocals, energy: s.energy };
  let last;
  if (s.mood === 'calm') last = sim.run(45, { ...opts, moment: 'calm' });
  else last = s.builds ? sim.show(120, { ...opts, every: s.builds }) : sim.run(60, opts);
  return { sim, last };
}
