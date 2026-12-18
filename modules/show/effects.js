import { TAU, clamp01, frac, makeRandom, toLinear } from './util.js';

// Every effect writes linear light for c.n LEDs into `out`. Brightness is
// thought of as perceived (0..1) and converted with toLinear().
// c: { t, dt, n, pos, dist, energy, beat, beatPhase, period, levels, build, pal, feel }
// c.feel (see director.js Feel) says how the music moves: adv beats this frame, act 0 in silence, tier 0..3,
// kick/hit/hat envelopes. Motion is phase += feel.adv * feel.act * rate, rate being a whole fraction per beat,
// so every effect stands still in silence and lines up with the beat otherwise.
// pos is 0..1 along the strip, dist is 0 at the centre and 1 at the ends.

function setLed(out, i, pal, L) {
  const k = i * 3;
  out[k] = pal.r * L;
  out[k + 1] = pal.g * L;
  out[k + 2] = pal.b * L;
}

function addLed(out, i, r, g, b, L) {
  const k = i * 3;
  out[k] += r * L;
  out[k + 1] += g * L;
  out[k + 2] += b * L;
}


const FALLBACK = { unit: null, adv: 0, clock: 0, act: 1, loud: 0.5, tier: 2, trust: 1, kick: 0, hit: 0, hat: 0, bass: 0.5, mid: 0.5, high: 0.5, lb: 0.5, lm: 0.5, lh: 0.5 };
// The feel of the music, or a steady one when an effect is used without a Director.
const feelOf = (c) => {
  if (c.feel) return c.feel;
  FALLBACK.adv = c.dt / c.period;
  FALLBACK.clock = c.beat;
  return FALLBACK;
};
const rate = (f, table) => table[f.tier];

// Beats per crossing: one of 1, 2, 4 or 8, whichever makes a crossing last closest to `seconds` at this
// tempo, so the picture stays comfortable: a longer unit at fast tempos, a shorter one at slow. Quiet music
// (tier 0) doubles it. A unit divides 8, so a head locked to it passes the same place on every bar line.
export function pickUnit(period, seconds, quiet = false) {
  let best = 1;
  let distance = Infinity;
  for (const unit of [1, 2, 4, 8]) {
    const d = Math.abs(Math.log((unit * period) / seconds));
    if (d < distance) {
      distance = d;
      best = unit;
    }
  }
  return quiet && best < 8 ? best * 2 : best;
}
const unitOf = (f, c, seconds) => (f.unit ? f.unit(seconds) : pickUnit(c.period, seconds));

// Position along a loop of `unit` beats, worked out from the beat clock and never accumulated, so it cannot
// drift from the music. Silence holds it still. When the beat cannot be trusted it moves slowly with the
// loudness instead of guessing where the beat is.
function phaseOf(st, c, f, unit) {
  st.locked = f.trust > (st.locked === false ? 0.45 : 0.3);
  if (f.act < 0.02) return st.p;
  if (st.locked) st.p = c.beat / unit;
  else st.p += (c.dt / (unit * c.period)) * 0.5 * (0.4 + f.loud);
  return st.p;
}
const newPhase = () => ({ p: 0, locked: true });
// Beat flare: bright just after the beat, only when the beat is trusted and there is sound.
const flare = (c, f, power) => Math.pow(1 - c.beatPhase, power) * f.act * clamp01((f.trust - 0.3) / 0.4);

function glow() {
  const sd = newPhase();
  const sb = newPhase();
  return {
    id: 'glow',
    name: 'Glow',
    render(out, c) {
      const { n, pos, pal } = c;
      const f = feelOf(c);
      const drift = 0.5 + phaseOf(sd, c, f, 16);
      const breath = 1.43 + phaseOf(sb, c, f, 8);
      const hue = 0.1 + drift * 0.02;
      const breathe = 0.75 + 0.25 * Math.sin(TAU * breath);
      const push = 0.22 * f.kick + 0.12 * f.hit;
      for (let i = 0; i < n; i++) {
        const w = 0.5 + 0.5 * Math.sin(TAU * (pos[i] * 1.3 - drift));
        pal.sample(pos[i] * 0.3 + hue);
        setLed(out, i, pal, toLinear(0.08 + w * w * (0.45 * breathe * (0.3 + 0.35 * f.loud + 0.5 * f.lm + 0.4 * f.lb) + push)));
      }
    },
  };
}

function flow() {
  const sp = newPhase();
  return {
    id: 'flow',
    name: 'Flow',
    render(out, c) {
      const { n, pos, pal } = c;
      const f = feelOf(c);
      const phase = phaseOf(sp, c, f, 4 * unitOf(f, c, 3)) + 0.03 * f.kick;
      const sharp = 1.6 + 1.4 * clamp01(c.energy * (0.4 + f.lm));
      const lift = 0.45 + 0.55 * f.lb + 0.2 * f.lm + 0.25 * f.kick + 0.15 * f.hit;
      for (let i = 0; i < n; i++) {
        const v = 0.5 + 0.5 * Math.sin(TAU * (pos[i] * 1.5 - phase) + 0.9 * Math.sin(TAU * phase * 0.7 + pos[i] * 3));
        pal.sample(pos[i] * 0.5 + phase * 0.35);
        setLed(out, i, pal, toLinear(0.04 + 0.96 * Math.pow(v, sharp) * lift));
      }
    },
  };
}

function pulse() {
  const POOL = 8;
  const born = new Float64Array(POOL);
  const strength = new Float32Array(POOL);
  const hue = new Float32Array(POOL);
  const live = new Uint8Array(POOL);
  const radius = new Float32Array(POOL);
  const amp = new Float32Array(POOL);
  const fill = new Float32Array(POOL);
  const invWidth = new Float32Array(POOL);
  const col = new Float32Array(POOL * 3);
  let next = 0;
  let lastBeat = NaN;
  let hueStep = 0;
  let hueDrift = 0;
  let lastSpawn = -Infinity;
  let clockNow = 0;

  // A kick that lands just after the grid pulse (or before it) strengthens
  // that pulse instead of stacking a second one. Rings age in beats, so they travel in step with the music.
  function spawn(clock, s) {
    if (clock - lastSpawn < 0.25) {
      const last = (next + POOL - 1) % POOL;
      if (live[last]) {
        strength[last] = Math.max(strength[last], s);
        return;
      }
    }
    const j = next;
    next = (next + 1) % POOL;
    born[j] = clock;
    strength[j] = s;
    hue[j] = hueStep;
    hueStep += 0.19;
    live[j] = 1;
    lastSpawn = clock;
  }

  return {
    id: 'pulse',
    name: 'Pulse',
    onEvent(e, c) {
      const clock = c.feel ? c.feel.clock : c.beat;
      if (e.type === 'kick') spawn(clock, 0.55 + 0.45 * clamp01(e.strength));
      else if (e.type === 'hit') spawn(clock, 1);
    },
    render(out, c) {
      const { n, dist, pal } = c;
      const f = feelOf(c);
      clockNow = f.clock;
      const beatIndex = Math.floor(c.beat);
      if (beatIndex !== lastBeat) {
        if (Number.isFinite(lastBeat) && f.act > 0.2 && f.trust >= 0.5) spawn(clockNow, 0.1 + 0.5 * f.lb + 0.2 * f.lm);
        lastBeat = beatIndex;
      }
      hueDrift += f.adv * f.act * 0.01;
      const speed = rate(f, [0.5, 1, 1, 3 / 2]);
      const decay = 3.2 - 1 * c.energy;
      let used = 0;
      for (let j = 0; j < POOL; j++) {
        if (!live[j]) continue;
        if (born[j] > clockNow) born[j] = clockNow; // born before the first frame, on another clock
        const age = clockNow - born[j];
        if (age > 3) {
          live[j] = 0;
          continue;
        }
        const width = 0.15 + 0.04 * age;
        radius[used] = age * speed;
        amp[used] = strength[j] * Math.exp(-age * decay);
        fill[used] = strength[j] * 0.55 * Math.exp(-age * 5);
        invWidth[used] = 1 / (2 * width * width);
        pal.sample(hue[j]);
        col[used * 3] = pal.r;
        col[used * 3 + 1] = pal.g;
        col[used * 3 + 2] = pal.b;
        used++;
      }
      const ambient = f.act * (0.06 + 0.65 * f.lb + 0.15 * f.lm + 0.2 * Math.max(flare(c, f, 4), f.kick));
      pal.sample(0.5 + hueDrift);
      const ar = pal.r;
      const ag = pal.g;
      const ab = pal.b;
      for (let i = 0; i < n; i++) {
        const d = dist[i];
        const La = toLinear(ambient * Math.pow(Math.max(0, 1 - 1.25 * d), 1.5));
        let r = ar * La;
        let g = ag * La;
        let b = ab * La;
        for (let u = 0; u < used; u++) {
          const off = d - radius[u];
          const L = toLinear(amp[u] * Math.exp(-off * off * invWidth[u]) + fill[u] * (1 - 0.6 * d));
          r += col[u * 3] * L;
          g += col[u * 3 + 1] * L;
          b += col[u * 3 + 2] * L;
        }
        const k = i * 3;
        out[k] = r;
        out[k + 1] = g;
        out[k + 2] = b;
      }
    },
  };
}

function chase() {
  const COMETS = 3;
  const sp = newPhase();
  return {
    id: 'chase',
    name: 'Chase',
    render(out, c) {
      const { n, pos, pal } = c;
      const f = feelOf(c);
      out.fill(0, 0, n * 3);
      // Whole fractions of the strip per beat, faster with the music's drive, and a push on every kick.
      // One crossing of the strip per 2 or 4 beats (1 to 2.5 s), the head on the same LED at every bar line.
      const unit = unitOf(f, c, 1.6);
      const phase = phaseOf(sp, c, f, unit) + 0.04 * f.kick + 0.03 * f.hit;
      const hue = sp.p / 32;
      const tail = 0.11 - 0.05 * clamp01(f.loud * (0.5 + c.energy));
      const gain = 0.4 + 0.45 * f.lb + 0.2 * f.lm + 0.12 * flare(c, f, 2) + 0.3 * f.kick + 0.15 * f.hit;
      for (let k = 0; k < COMETS; k++) {
        const head = frac(phase + k / COMETS);
        pal.sample(k / COMETS + hue);
        const { r, g, b } = pal;
        for (let i = 0; i < n; i++) {
          const behind = frac(head - pos[i]);
          const ahead = frac(pos[i] - head);
          const p = Math.max(Math.exp(-behind / tail), 0.8 * Math.exp(-ahead / 0.015));
          addLed(out, i, r, g, b, toLinear(p * gain));
        }
      }
    },
  };
}

// Sparkle has two voices. Glints (hats and bright highs) land anywhere, on the half-beat grid. Notes
// (event { type: 'note', pitch: 0..1, strength: 0..1 }, or the Director's guess from the levels) land at the
// place their pitch gives, low at the start of the strip and high at the end, and fade like a plucked string.
function sparkle() {
  const POOL = 64;
  const spot = new Int32Array(POOL);
  const t0 = new Float64Array(POOL);
  const strength = new Float32Array(POOL);
  const hue = new Float32Array(POOL);
  const live = new Uint8Array(POOL);
  const kind = new Uint8Array(POOL); // 0 glint, 1 note
  const random = makeRandom(7);
  let next = 0;
  const sw = newPhase();
  let lastStep = NaN;
  let lastNoteAt = -Infinity;

  function spawn(c, s, at, type) {
    const j = next;
    next = (next + 1) % POOL;
    spot[j] = at;
    t0[j] = c.t;
    strength[j] = s;
    hue[j] = type ? 0.1 + 0.8 * (at / Math.max(1, c.n - 1)) : random();
    kind[j] = type;
    live[j] = 1;
  }

  return {
    id: 'sparkle',
    name: 'Sparkle',
    onEvent(e, c) {
      if (e.type === 'hat') {
        const glints = 1 + Math.min(5, Math.floor(c.n / 30)) + (random() < 0.5 ? 1 : 0);
        for (let k = 0; k < glints; k++) spawn(c, 0.6 + 0.4 * clamp01(e.strength), Math.floor(random() * c.n), 0);
      } else if (e.type === 'note' && Number.isFinite(e.pitch)) {
        if (c.t - lastNoteAt < 0.04) return;
        lastNoteAt = c.t;
        const at = Math.round(clamp01(e.pitch) * (c.n - 1));
        spawn(c, 0.55 + 0.45 * clamp01(Number.isFinite(e.strength) ? e.strength : 0.7), at, 1);
      }
    },
    render(out, c) {
      const { n, pos, pal, t } = c;
      const f = feelOf(c);
      const wash = phaseOf(sw, c, f, 16);
      const hueDrift = wash * 0.1;
      // Glints on every half beat, as many as the highs ask for.
      const step = Math.floor(c.beat * 2);
      if (step !== lastStep) {
        if (Number.isFinite(lastStep) && f.act > 0.1) {
          let expected = (0.35 + 2.2 * c.levels.high) * (0.5 + c.energy) * Math.max(1, n / 30);
          while (expected > 0) {
            if (random() < expected) spawn(c, 0.4 + 0.5 * random(), Math.floor(random() * n), 0);
            expected -= 1;
          }
        }
        lastStep = step;
      }
      const lift = 0.1 * f.act + 0.14 * f.kick + 0.08 * f.hit;
      for (let i = 0; i < n; i++) {
        const w = 0.5 + 0.5 * Math.sin(TAU * (pos[i] * 2 - wash));
        pal.sample(pos[i] * 0.4 + hueDrift);
        setLed(out, i, pal, toLinear(0.03 * f.act + 0.02 + lift * w + (0.03 + 0.2 * f.lm + 0.12 * f.lh) * w));
      }
      const sigma = Math.max(0.7, n * 0.004);
      const twoSigma2 = 2 * sigma * sigma;
      const reach = Math.ceil(3 * sigma);
      const noteSigma = Math.max(1, n * 0.02);
      const twoNote = 2 * noteSigma * noteSigma;
      const noteReach = Math.ceil(3 * noteSigma);
      for (let j = 0; j < POOL; j++) {
        if (!live[j]) continue;
        const age = Math.max(0, t - t0[j]);
        const note = kind[j] === 1;
        if (age > (note ? 1.2 : 0.8)) {
          live[j] = 0;
          continue;
        }
        const peak = strength[j] * Math.exp(-age * (note ? 3.5 : 9));
        pal.sample(hue[j]);
        const white = note ? 0.35 : 0.5;
        const r = pal.r + (1 - pal.r) * white;
        const g = pal.g + (1 - pal.g) * white;
        const b = pal.b + (1 - pal.b) * white;
        const wide = note ? noteReach : reach;
        const two = note ? twoNote : twoSigma2;
        const lo = Math.max(0, spot[j] - wide);
        const hi = Math.min(n - 1, spot[j] + wide);
        for (let i = lo; i <= hi; i++) {
          const off = i - spot[j];
          addLed(out, i, r, g, b, toLinear(peak * Math.exp(-(off * off) / two)));
        }
      }
    },
  };
}

function wave() {
  const sp = newPhase();
  let bass = 0;
  return {
    id: 'wave',
    name: 'Wave',
    render(out, c) {
      const { n, dist, pal } = c;
      const f = feelOf(c);
      bass = Math.max(c.levels.bass, bass - c.dt * 2.5);
      const phase = phaseOf(sp, c, f, unitOf(f, c, 2.4)) + 0.04 * f.kick;
      const hue = sp.p / 32;
      const amp = clamp01(0.15 + 0.5 * f.lb + 0.3 * f.lm + 0.12 * f.lh + 0.2 * flare(c, f, 2) + 0.2 * f.hit);
      const sharp = 2.5 + 1.5 * c.energy * (0.4 + f.lm);
      for (let i = 0; i < n; i++) {
        const v = 0.5 + 0.5 * Math.sin(TAU * (dist[i] * 1.4 - phase));
        pal.sample(dist[i] * 0.5 + hue);
        setLed(out, i, pal, toLinear(amp * f.act * Math.pow(v, sharp)));
      }
    },
  };
}

function build() {
  const COMETS = 4;
  let phase = 0;
  let hue = 0;
  return {
    id: 'build',
    name: 'Build',
    render(out, c) {
      const { n, pos, pal } = c;
      const f = feelOf(c);
      const b = clamp01(c.build);
      const move = Math.max(f.act, b);
      phase += f.adv * move * (0.06 + 0.45 * b * b) * (1 + 0.8 * f.kick);
      hue += f.adv * move * 0.01;
      const tail = 0.14 - 0.08 * b;
      const gain = 0.4 + 0.45 * b + 0.2 * f.lb;
      const white = 0.85 * Math.pow(b, 1.5);
      const floor = 0.03 + 0.22 * b * b + 0.06 * f.kick;
      for (let i = 0; i < n; i++) {
        pal.sample(pos[i] * 0.5 + hue);
        setLed(out, i, pal, toLinear(floor));
      }
      for (let k = 0; k < COMETS; k++) {
        const head = frac(phase + k / COMETS);
        pal.sample(k / COMETS + hue);
        const r = pal.r + (1 - pal.r) * white;
        const g = pal.g + (1 - pal.g) * white;
        const bl = pal.b + (1 - pal.b) * white;
        for (let i = 0; i < n; i++) {
          const behind = frac(head - pos[i]);
          const ahead = frac(pos[i] - head);
          const p = Math.max(Math.exp(-behind / tail), 0.8 * Math.exp(-ahead / 0.015));
          addLed(out, i, r, g, bl, toLinear(p * gain));
        }
      }
    },
  };
}

function rush() {
  const COMETS = 3;
  const tail = 0.055;
  const sp = newPhase();
  return {
    id: 'rush',
    name: 'Rush',
    render(out, c) {
      const { n, pos, dist, pal } = c;
      const f = feelOf(c);
      // Sweeps start and end on beats: one crossing per beat (per 2 at very quiet).
      const unit = unitOf(f, c, 0.5);
      const phase = phaseOf(sp, c, f, unit) + 0.03 * f.kick + 0.03 * f.hit;
      const hue = sp.p / 4;
      const fill = flare(c, f, 4) * (0.5 + 0.4 * c.levels.bass);
      const punch = 0.7 + 0.15 * c.levels.bass + 0.15 * f.lb;
      for (let i = 0; i < n; i++) {
        let strongest = 0;
        for (let k = 0; k < COMETS; k++) {
          const forward = frac(frac(phase + k / COMETS) - pos[i]);
          const backward = frac(pos[i] - frac(-phase + k / COMETS + 1 / (2 * COMETS)));
          strongest = Math.max(strongest, Math.exp(-forward / tail), Math.exp(-backward / tail));
        }
        pal.sample(pos[i] * 0.7 + hue);
        setLed(out, i, pal, toLinear(strongest * punch * (0.55 + 0.45 * f.lb) + (fill + 0.25 * f.lb) * (1 - 0.85 * dist[i])));
      }
    },
  };
}

const FACTORIES = [glow, flow, pulse, chase, sparkle, wave, build, rush];

export const EFFECT_LIST = FACTORIES.map((make) => {
  const { id, name } = make();
  return { id, name };
});

export const createEffects = () => FACTORIES.map((make) => make());
