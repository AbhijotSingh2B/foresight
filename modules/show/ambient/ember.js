import { TAU, makeRandom } from '../util.js';

// Ember glow: a warm bed of coals, each LED slowly brightening and fading on its own beat.
export default {
  id: 'ember',
  name: 'Ember glow',
  render(out, c, st) {
    if (st.n !== c.n) {
      const rand = makeRandom(31 + c.n);
      st.n = c.n;
      st.a = Float32Array.from({ length: c.n }, () => 0.11 + 0.1 * rand());
      st.b = Float32Array.from({ length: c.n }, () => 0.23 + 0.17 * rand());
      st.pa = Float32Array.from({ length: c.n }, () => rand());
      st.pb = Float32Array.from({ length: c.n }, () => rand());
    }
    for (let i = 0; i < c.n; i++) {
      const flicker = 0.5 + 0.3 * Math.sin(TAU * (c.t * st.a[i] + st.pa[i])) + 0.2 * Math.sin(TAU * (c.t * st.b[i] + st.pb[i]));
      const level = 0.04 + 0.08 * flicker * flicker;
      c.pal.sample(0.02 + 0.2 * flicker);
      out[i * 3] = c.pal.r * level;
      out[i * 3 + 1] = c.pal.g * level;
      out[i * 3 + 2] = c.pal.b * level;
    }
  },
};
