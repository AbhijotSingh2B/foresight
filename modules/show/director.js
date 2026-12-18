import { smoothstep } from './util.js';

const POOLS = {
  silence: ['glow'],
  calm: ['flow', 'sparkle'],
  groove: ['pulse', 'chase', 'wave', 'sparkle'],
  build: ['build'],
  drop: ['rush', 'chase'],
};
const ROTATE_BEATS = 16;
const CROSSFADE = 0.4;

// Picks which effect shows, rotates through a moment's pool every 16 beats
// and crossfades between effects.
export class Director {
  constructor(effects) {
    this.effects = new Map(effects.map((effect) => [effect.id, effect]));
    this.current = null;
    this.previous = null;
    this.fade = 1;
    this.moment = null;
    this.momentBeat = 0;
    this.bank = -1;
    this.scratch = new Float32Array(0);
  }

  resize(count) {
    this.scratch = new Float32Array(count * 3);
  }

  event(e, c) {
    for (const effect of this.effects.values()) if (effect.onEvent) effect.onEvent(e, c);
  }

  choose(setting, moment, beat) {
    if (this.effects.has(setting)) return setting;
    const pool = POOLS[moment] || POOLS.groove;
    if (moment !== this.moment) {
      this.moment = moment;
      this.momentBeat = beat;
      this.bank++;
    }
    const rotations = Math.floor(Math.max(0, beat - this.momentBeat) / ROTATE_BEATS);
    const varied = moment === 'calm' || moment === 'groove';
    return pool[((varied ? this.bank : 0) + rotations) % pool.length];
  }

  render(out, c, setting, moment) {
    const want = this.choose(setting, moment, c.beat);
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
