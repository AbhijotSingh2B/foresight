import { TAU, clamp01, frac, makeRandom, toLinear } from './util.js';

// Every effect writes linear light for c.n LEDs into `out`. Brightness is
// thought of as perceived (0..1) and converted with toLinear().
// c: { t, dt, n, pos, dist, energy, beat, beatPhase, period, levels, build, pal }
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

function glow() {
  return {
    id: 'glow',
    name: 'Glow',
    render(out, c) {
      const { n, pos, pal, t } = c;
      const breathe = 0.75 + 0.25 * Math.sin(t * 0.9);
      for (let i = 0; i < n; i++) {
        const w = 0.5 + 0.5 * Math.sin(TAU * (pos[i] * 1.3 - t * 0.05));
        pal.sample(pos[i] * 0.3 + t * 0.01);
        setLed(out, i, pal, toLinear(0.08 + 0.55 * w * w * breathe));
      }
    },
  };
}

function flow() {
  let phase = 0;
  return {
    id: 'flow',
    name: 'Flow',
    render(out, c) {
      const { n, pos, pal } = c;
      phase += c.dt * (0.1 + 0.25 * c.energy);
      const sharp = 1.6 + 1.4 * c.energy;
      const lift = 0.8 + 0.2 * c.levels.bass;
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
  const t0 = new Float64Array(POOL);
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
  let lastSpawn = -Infinity;

  // A kick that lands just after the grid pulse (or before it) strengthens
  // that pulse instead of stacking a second one.
  function spawn(t, s) {
    if (t - lastSpawn < 0.12) {
      const last = (next + POOL - 1) % POOL;
      if (live[last]) {
        strength[last] = Math.max(strength[last], s);
        return;
      }
    }
    const j = next;
    next = (next + 1) % POOL;
    t0[j] = t;
    strength[j] = s;
    hue[j] = hueStep;
    hueStep += 0.19;
    live[j] = 1;
    lastSpawn = t;
  }

  return {
    id: 'pulse',
    name: 'Pulse',
    onEvent(e, c) {
      if (e.type === 'kick') spawn(c.t, 0.55 + 0.45 * clamp01(e.strength));
    },
    render(out, c) {
      const { n, dist, pal, t } = c;
      const beatIndex = Math.floor(c.beat);
      if (beatIndex !== lastBeat) {
        if (Number.isFinite(lastBeat)) spawn(t, 0.6);
        lastBeat = beatIndex;
      }
      const speed = 1.3 + 1.7 * c.energy;
      const decay = 5.2 - 1.4 * c.energy;
      let used = 0;
      for (let j = 0; j < POOL; j++) {
        if (!live[j]) continue;
        const age = Math.max(0, t - t0[j]);
        if (age > 1.4) {
          live[j] = 0;
          continue;
        }
        const width = 0.15 + 0.08 * age;
        radius[used] = age * speed;
        amp[used] = strength[j] * Math.exp(-age * decay);
        fill[used] = strength[j] * 0.55 * Math.exp(-age * 10);
        invWidth[used] = 1 / (2 * width * width);
        pal.sample(hue[j]);
        col[used * 3] = pal.r;
        col[used * 3 + 1] = pal.g;
        col[used * 3 + 2] = pal.b;
        used++;
      }
      const ambient = 0.28 + 0.2 * Math.pow(1 - c.beatPhase, 4);
      pal.sample(0.5 + t * 0.015);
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
  return {
    id: 'chase',
    name: 'Chase',
    render(out, c) {
      const { n, pos, pal } = c;
      out.fill(0, 0, n * 3);
      const rate = 0.18 + 0.3 * c.energy;
      const tail = 0.16 - 0.06 * c.energy;
      const gain = 0.6 + 0.4 * Math.pow(1 - c.beatPhase, 2);
      for (let k = 0; k < COMETS; k++) {
        const head = frac(c.beat * rate + k / COMETS);
        pal.sample(k / COMETS + c.beat * 0.01);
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

function sparkle() {
  const POOL = 40;
  const spot = new Int32Array(POOL);
  const t0 = new Float64Array(POOL);
  const strength = new Float32Array(POOL);
  const hue = new Float32Array(POOL);
  const live = new Uint8Array(POOL);
  const random = makeRandom(7);
  let next = 0;

  function spawn(c, s) {
    const j = next;
    next = (next + 1) % POOL;
    spot[j] = Math.floor(random() * c.n);
    t0[j] = c.t;
    strength[j] = s;
    hue[j] = random();
    live[j] = 1;
  }

  return {
    id: 'sparkle',
    name: 'Sparkle',
    onEvent(e, c) {
      if (e.type !== 'hat') return;
      const glints = 1 + Math.min(5, Math.floor(c.n / 30)) + (random() < 0.5 ? 1 : 0);
      for (let k = 0; k < glints; k++) spawn(c, 0.6 + 0.4 * clamp01(e.strength));
    },
    render(out, c) {
      const { n, pos, pal, t } = c;
      let expected = (1.2 + 6 * c.levels.high) * (0.5 + c.energy) * c.dt * Math.max(1, n / 30);
      while (expected > 0) {
        if (random() < expected) spawn(c, 0.4 + 0.5 * random());
        expected -= 1;
      }
      for (let i = 0; i < n; i++) {
        const w = 0.5 + 0.5 * Math.sin(TAU * (pos[i] * 2 + t * 0.08));
        pal.sample(pos[i] * 0.4 + t * 0.02);
        setLed(out, i, pal, toLinear(0.06 + 0.1 * w));
      }
      const sigma = Math.max(0.7, n * 0.004);
      const twoSigma2 = 2 * sigma * sigma;
      const reach = Math.ceil(3 * sigma);
      for (let j = 0; j < POOL; j++) {
        if (!live[j]) continue;
        const age = Math.max(0, t - t0[j]);
        if (age > 0.8) {
          live[j] = 0;
          continue;
        }
        const peak = strength[j] * Math.exp(-age * 9);
        pal.sample(hue[j]);
        const r = pal.r + (1 - pal.r) * 0.5;
        const g = pal.g + (1 - pal.g) * 0.5;
        const b = pal.b + (1 - pal.b) * 0.5;
        const lo = Math.max(0, spot[j] - reach);
        const hi = Math.min(n - 1, spot[j] + reach);
        for (let i = lo; i <= hi; i++) {
          const off = i - spot[j];
          addLed(out, i, r, g, b, toLinear(peak * Math.exp(-(off * off) / twoSigma2)));
        }
      }
    },
  };
}

function wave() {
  let phase = 0;
  let bass = 0;
  return {
    id: 'wave',
    name: 'Wave',
    render(out, c) {
      const { n, dist, pal } = c;
      bass = Math.max(c.levels.bass, bass - c.dt * 2.5);
      phase += c.dt * (0.5 + 0.6 * c.energy + 1.8 * bass * c.energy);
      const amp = clamp01(0.3 + 0.7 * bass + 0.2 * Math.pow(1 - c.beatPhase, 2));
      const sharp = 2.5 + 1.5 * c.energy;
      for (let i = 0; i < n; i++) {
        const v = 0.5 + 0.5 * Math.sin(TAU * (dist[i] * 1.4 - phase));
        pal.sample(dist[i] * 0.5 + phase * 0.1);
        setLed(out, i, pal, toLinear(amp * Math.pow(v, sharp)));
      }
    },
  };
}

function build() {
  const COMETS = 4;
  let phase = 0;
  return {
    id: 'build',
    name: 'Build',
    render(out, c) {
      const { n, pos, pal, t } = c;
      const b = clamp01(c.build);
      phase += (c.dt * (0.12 + 0.9 * b * b)) / c.period;
      const tail = 0.14 - 0.08 * b;
      const gain = 0.55 + 0.45 * b;
      const white = 0.85 * Math.pow(b, 1.5);
      const floor = 0.03 + 0.22 * b * b;
      for (let i = 0; i < n; i++) {
        pal.sample(pos[i] * 0.5 + t * 0.02);
        setLed(out, i, pal, toLinear(floor));
      }
      for (let k = 0; k < COMETS; k++) {
        const head = frac(phase + k / COMETS);
        pal.sample(k / COMETS + t * 0.02);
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
  let phase = 0;
  return {
    id: 'rush',
    name: 'Rush',
    render(out, c) {
      const { n, pos, dist, pal } = c;
      phase += (c.dt * (0.5 + 0.25 * c.energy)) / c.period;
      const fill = Math.pow(1 - c.beatPhase, 4) * (0.5 + 0.4 * c.levels.bass);
      const punch = 0.85 + 0.15 * c.levels.bass;
      for (let i = 0; i < n; i++) {
        let strongest = 0;
        for (let k = 0; k < COMETS; k++) {
          const forward = frac(frac(phase + k / COMETS) - pos[i]);
          const backward = frac(pos[i] - frac(-phase + k / COMETS + 1 / (2 * COMETS)));
          strongest = Math.max(strongest, Math.exp(-forward / tail), Math.exp(-backward / tail));
        }
        pal.sample(pos[i] * 0.7 + c.beat * 0.25);
        setLed(out, i, pal, toLinear(strongest * punch + fill * (1 - 0.85 * dist[i])));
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
