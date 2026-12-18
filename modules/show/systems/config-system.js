import { Director } from '../director.js';
import { createEffects } from '../effects.js';
import { clamp01, finiteOr } from '../util.js';
import { BaseSystem } from './base.js';

const PICKED_GAIN = 0.9;
const HIT_TYPES = { hit: false, kick: false, snare: true, clap: true };

/**
 * A dependent system written as config only: `config.look = { effects: [ids from effects.js], strobe: { hits } }`.
 * It plays the listed effects, one per song part in turn, and lets the base do pads, drops, the automatic
 * strobe, themes and the flash limiter. `strobe.hits` flashes part of the strip on hits (through the limiter).
 */
export class ConfigSystem extends BaseSystem {
  constructor(config, options = {}) {
    super({ ...options, look: config.look });
  }

  setup() {
    this.director = new Director(createEffects());
  }

  onResize(n) {
    this.director.resize(n);
  }

  get look() {
    return this.options?.look ?? {};
  }

  onEvent(e, t) {
    this.director.event(e, this.ctx);
    const hits = this.look.strobe?.hits;
    if (hits && e.type in HIT_TYPES) this.pulse(t, clamp01(finiteOr(e.strength, 0.5)), { accent: HIT_TYPES[e.type] });
  }

  draw(t, dt, left, gain) {
    const ids = this.look.effects?.length ? this.look.effects : ['glow'];
    const id = this.settings.effect === 'auto' ? ids[this.part % ids.length] : this.settings.effect;
    this.director.render(this.base, this.ctx, id, this.moment);
    for (let i = 0; i < this.base.length; i++) this.base[i] *= gain * PICKED_GAIN;
    return 0;
  }

  effectName() {
    const ids = this.look.effects ?? [];
    return this.settings.effect === 'auto' ? ids[this.part % (ids.length || 1)] ?? 'hold' : this.settings.effect;
  }
}
