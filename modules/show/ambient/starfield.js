import { TAU, makeRandom } from '../util.js';

// Starfield: every LED is a star with its own slow twinkle, a few bright for a moment, most nearly dark.
export default {
  id: 'starfield',
  name: 'Starfield',
  render(out, c, st) {
    if (st.n !== c.n) {
      const rand = makeRandom(7 + c.n);
      st.n = c.n;
      st.rate = Float32Array.from({ length: c.n }, () => 0.04 + 0.08 * rand());
      st.phase = Float32Array.from({ length: c.n }, () => rand());
      st.hue = Float32Array.from({ length: c.n }, () => rand());
    }
    for (let i = 0; i < c.n; i++) {
      const wave = Math.max(0, Math.sin(TAU * (c.t * st.rate[i] + st.phase[i])));
      const level = 0.035 + 0.085 * wave ** 4;
      c.pal.sample(st.hue[i]);
      out[i * 3] = c.pal.r * level;
      out[i * 3 + 1] = c.pal.g * level;
      out[i * 3 + 2] = c.pal.b * level;
    }
  },
};
