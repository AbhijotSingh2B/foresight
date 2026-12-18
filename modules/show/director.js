import { pickUnit } from './effects.js';
import { clamp, clamp01, finiteOr, smoothstep } from './util.js';

const POOLS = {
  silence: ['glow'],
  calm: ['flow', 'sparkle'],
  groove: ['pulse', 'chase', 'wave', 'sparkle'],
  build: ['build'],
  drop: ['rush', 'chase'],
};
const BAR = 4;
const MIN_HOLD_BARS = 4; // 16 beats
const MIN_FIT = 0.25;
const STALE_PER_HOLD = 0.1;
const RECENT_PENALTY = 0.2;
const RECENT_BEATS = 16;
const SWITCH_MARGIN = 0.02;
const CROSSFADE = 0.4;
const SETTLE = 10; // seconds
const SETTLE_MARGIN = 0.25;

// Beat steps an effect moves per beat at each activity tier (0 quiet .. 3 loud), always whole fractions.
export const TIERS = 4;

/**
 * What the music is doing right now, learned from the levels and events an effect already gets.
 * The Director fills it once a frame and hands it to every effect as c.feel.
 *   adv      beats moved this frame; follows the beat grid when it is trusted and loudness when it is not
 *   clock    all advances added up: a beat clock that never jumps
 *   act      0..1, 0 in silence: motion stops
 *   loud     smoothed loudness 0..1
 *   tier     0..3, how fast to move; only changes on bar lines
 *   trust    0..1, how well kicks land on the beat grid
 *   kick, hit, hat   envelopes 0..1 that jump on the event and fade
 *   lb, lm, lh   bass, mid and high levels followed every frame: fast attack (0.04 s), slow release (0.35 s),
 *                so soft songs with few events still breathe with the sound
 * Plus the rates the fit scores are made of.
 */
export class Feel {
  constructor() {
    this.adv = 0;
    this.clock = 0;
    this.act = 0;
    this.loud = 0;
    this.tier = 2;
    this.trust = 0.6;
    this.kick = 0;
    this.hit = 0;
    this.hat = 0;
    this.lb = 0;
    this.lm = 0;
    this.lh = 0;
    this.bass = 0;
    this.mid = 0;
    this.high = 0;
    this.align = 0;
    this.kickPB = 0;
    this.hatPB = 0;
    this.noteRate = 0;
    this.bpm = 0;
    this.barIndex = NaN;
    this.latch = 0.5; // the tempo, as it was on the last bar line: units only change on bar lines
    this.barTick = false;
    this.age = 0;
    this.kicks = 0;
    this.hats = 0;
    this.notes = 0;
    this.lastBeat = NaN;
    this.lastRealNote = -Infinity;
    this.lastNote = -Infinity;
    this.slow = 0;
    this.started = false;
  }

  event(e, c) {
    const s = clamp01(finiteOr(e.strength, 0.7));
    if (e.type === 'kick' || e.type === 'hit') {
      const dist = Math.abs(c.beat - Math.round(c.beat));
      const aligned = dist < 0.1 ? 1 : 0;
      this.trust += (aligned - this.trust) * 0.12;
      if (e.type === 'kick') {
        this.kick = Math.max(this.kick, s);
        this.kicks++;
        this.align += (aligned - this.align) * 0.2;
      } else {
        this.hit = Math.max(this.hit, s);
      }
    } else if (e.type === 'hat') {
      this.hat = Math.max(this.hat, s);
      this.hats++;
    } else if (e.type === 'note') {
      this.notes++;
      this.lastRealNote = c.t;
    }
  }

  // Advances everything one frame. Returns the notes it heard from the levels alone, if any.
  step(c) {
    const dt = clamp(finiteOr(c.dt, 0.025), 0, 0.25);
    const lv = c.levels;
    const period = c.period > 0 ? c.period : 0.5;
    this.bpm = 60 / period;
    this.age += dt;
    this.kick *= Math.exp(-dt / 0.14);
    this.hit *= Math.exp(-dt / 0.4);
    this.hat *= Math.exp(-dt / 0.07);
    const inst = 0.5 * lv.bass + 0.3 * lv.mid + 0.2 * lv.high;
    this.loud += (inst - this.loud) * (1 - Math.exp(-dt / (inst > this.loud ? 0.08 : 0.5)));
    const follow = (now, target) => now + (target - now) * (1 - Math.exp(-dt / (target > now ? 0.04 : 0.35)));
    this.lb = follow(this.lb, lv.bass);
    this.lm = follow(this.lm, lv.mid);
    this.lh = follow(this.lh, lv.high);
    const slow = 1 - Math.exp(-dt / 1.5);
    this.bass += (lv.bass - this.bass) * slow;
    this.mid += (lv.mid - this.mid) * slow;
    this.high += (lv.high - this.high) * slow;
    this.act = smoothstep(0.03, 0.18, this.loud);

    let step = c.beat - this.lastBeat;
    if (!(step >= 0 && step <= 1)) step = dt / period;
    this.lastBeat = c.beat;
    this.adv = this.trust * step + (1 - this.trust) * (dt / period) * (0.5 + this.loud);
    this.clock += this.adv;

    // Rates per beat, with the start of the song not counted as quiet.
    const warm = (tc) => Math.max(0.25, 1 - Math.exp(-this.age / tc));
    this.kicksLeft = (this.kicksLeft ?? 0) * Math.exp(-dt / 6);
    this.hatsLeft = (this.hatsLeft ?? 0) * Math.exp(-dt / 4);
    this.notesLeft = (this.notesLeft ?? 0) * Math.exp(-dt / 4);
    if (this.kicks) this.kicksLeft += this.kicks;
    if (this.hats) this.hatsLeft += this.hats;
    if (this.notes) this.notesLeft += this.notes;
    this.kicks = this.hats = this.notes = 0;
    this.kickPB = (this.kicksLeft / 6 / warm(6)) * period;
    this.hatPB = (this.hatsLeft / 4 / warm(4)) * period;
    this.noteRate = this.notesLeft / 4 / warm(4);

    const bar = Math.floor(c.beat / BAR);
    this.barTick = bar !== this.barIndex;
    if (this.barTick || !this.started) {
      this.latch = period;
      const v = this.loud * (0.5 + c.energy);
      this.tier = v < 0.18 ? 0 : v < 0.35 ? 1 : v < 0.6 ? 2 : 3;
    }
    this.barIndex = bar;
    this.started = true;

    // Notes heard in the levels: a quick rise in mid and high sound. Used only when no note events arrive.
    const level = (lv.mid + lv.high) / 2;
    const heard = [];
    if (!this.seeded) {
      this.slow = level;
      this.seeded = true;
    }
    const rise = level - this.slow;
    this.slow += (level - this.slow) * (1 - Math.exp(-dt / 0.35));
    if (rise > 0.07 && level > 0.12 && c.t - this.lastNote > 0.12 && c.t - this.lastRealNote > 3) {
      this.lastNote = c.t;
      this.notesLeft += 1;
      heard.push({ type: 'note', time: c.t, pitch: lv.high / (lv.mid + lv.high + 1e-6), strength: clamp01(0.3 + rise * 3), heard: true });
    }
    return heard;
  }

  // Beats per crossing for an effect that wants one crossing about `seconds` long, at the tempo of the last bar line.
  unit(seconds) {
    return pickUnit(this.latch, seconds, this.tier === 0);
  }

  // How well each effect suits the music, 0..1.
  fit(id) {
    const drive = smoothstep(0.45, 0.9, this.kickPB) * smoothstep(0.5, 0.85, this.align);
    const hats = Math.max(smoothstep(0.8, 1.8, this.hatPB), 0.7 * smoothstep(0.45, 0.8, this.high));
    const light = 1 - smoothstep(0.15, 0.5, this.kickPB);
    const notes = smoothstep(0.2, 1.5, this.noteRate);
    const melodic = smoothstep(0.3, 0.55, this.mid) * light * (0.5 + 0.5 * notes);
    switch (id) {
      case 'chase':
        return 0.95 * drive * hats * smoothstep(100, 112, this.bpm) * (0.6 + 0.4 * smoothstep(0.3, 0.7, this.loud));
      case 'pulse':
        return 0.3 + 0.5 * smoothstep(0.35, 0.8, this.kickPB) * smoothstep(0.4, 0.8, this.align) * (0.5 + 0.5 * smoothstep(0.3, 0.8, this.bass));
      case 'wave': {
        const share = this.mid / (this.bass + this.mid + this.high + 1e-6);
        return (0.3 + 0.45 * smoothstep(0.35, 0.6, share) * (1 - 0.7 * hats) * (0.5 + 0.5 * smoothstep(0.3, 0.6, this.loud))) * (1 - 0.5 * melodic);
      }
      case 'sparkle':
        return Math.max(0.9 * melodic, 0.15 + 0.7 * hats * smoothstep(0.3, 0.6, this.high));
      case 'flow':
        return 0.5;
      case 'rush':
        return 0.7;
      default:
        return 0.5;
    }
  }
}

// Picks which effect shows and crossfades between effects. Within a moment it picks by fit to the music:
// only on a bar line, never sooner than 16 beats after the last change, with the effect on show growing
// stale and recently shown ones held back a little, so a steady song still moves around.
export class Director {
  constructor(effects) {
    this.effects = new Map(effects.map((effect) => [effect.id, effect]));
    this.current = null;
    this.previous = null;
    this.fade = 1;
    this.moment = null;
    this.target = null;
    this.startBar = 0;
    this.left = new Map();
    this.feel = new Feel();
    this.scratch = new Float32Array(0);
  }

  resize(count) {
    this.scratch = new Float32Array(count * 3);
  }

  event(e, c) {
    this.feel.event(e, c);
    this.send(e, c);
  }

  send(e, c) {
    for (const effect of this.effects.values()) if (effect.onEvent) effect.onEvent(e, c);
  }

  score(id, moment) {
    const fit = this.feel.fit(id);
    return moment === 'drop' && id === 'chase' ? fit * 0.9 : fit;
  }

  choose(setting, moment, c) {
    if (this.effects.has(setting)) return setting;
    const pool = (POOLS[moment] || POOLS.groove).filter((id) => this.effects.has(id));
    const feel = this.feel;
    const bar = feel.barIndex;
    const pick = () => {
      let best = pool[0];
      let bestScore = -Infinity;
      for (const id of pool) {
        const s = this.score(id, moment) - this.recent(id);
        if (s > bestScore) {
          best = id;
          bestScore = s;
        }
      }
      return best;
    };
    const change = (id) => {
      if (this.target && this.target !== id) this.left.set(this.target, feel.clock);
      this.target = id;
      this.startBar = bar;
    };
    const changed = moment !== this.moment;
    this.moment = moment;
    if (this.target === null || !pool.includes(this.target)) {
      if (pool.length) change(pick());
    } else if (changed && pool.length === 1) {
      change(pool[0]);
    } else if (feel.barTick && bar - this.startBar >= (feel.age < SETTLE ? 1 : MIN_HOLD_BARS) && pool.length > 1) {
      const held = (bar - this.startBar) / MIN_HOLD_BARS;
      // The first seconds of a song are a guess: a clearly better fit may replace it on the next bar.
      const margin = bar - this.startBar < MIN_HOLD_BARS ? SETTLE_MARGIN : SWITCH_MARGIN;
      // Chase is the loudest-looking effect, so it tires faster.
      const mine = this.score(this.target, moment) - STALE_PER_HOLD * held * (this.target === 'chase' ? 2.5 : 1);
      let best = null;
      let bestScore = -Infinity;
      for (const id of pool) {
        if (id === this.target) continue;
        const fit = this.score(id, moment);
        if (fit < MIN_FIT) continue;
        const s = fit - this.recent(id);
        if (s > bestScore) {
          best = id;
          bestScore = s;
        }
      }
      if (best && bestScore > mine + margin) change(best);
    }
    return this.target;
  }

  recent(id) {
    const at = this.left.get(id);
    if (at === undefined) return 0;
    return RECENT_PENALTY * clamp01(1 - (this.feel.clock - at) / RECENT_BEATS);
  }

  render(out, c, setting, moment) {
    const feel = this.feel;
    c.feel = feel;
    const heard = feel.step(c);
    for (const e of heard) this.send(e, c);
    const want = this.choose(setting, moment, c);
    if (this.current === null) {
      this.current = want;
    } else if (want !== this.current && this.fade >= 1) {
      this.previous = this.current;
      this.current = want;
      this.fade = 0;
    }
    this.effects.get(this.current).render(out, c);
    if (this.fade < 1) {
      this.effects.get(this.previous).render(this.scratch, c);
      const w = smoothstep(0, 1, this.fade);
      const length = c.n * 3;
      for (let i = 0; i < length; i++) out[i] = this.scratch[i] * (1 - w) + out[i] * w;
      this.fade += c.dt / CROSSFADE;
    }
  }
}
