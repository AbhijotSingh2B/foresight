import { TAU } from '../util.js';

// Aurora drift: two slow curtains of light slide along the strip while the colour wanders the theme.
export default {
  id: 'aurora',
  name: 'Aurora drift',
  render(out, c) {
    for (let i = 0; i < c.n; i++) {
      const x = c.pos[i];
      const a = 0.5 + 0.5 * Math.sin(TAU * (x * 1.3 - c.t / 25));
      const b = 0.5 + 0.5 * Math.sin(TAU * (x * 0.7 + c.t / 40));
      const level = 0.04 + 0.08 * a * b;
      c.pal.sample(x * 0.6 + c.t / 60);
      out[i * 3] = c.pal.r * level;
      out[i * 3 + 1] = c.pal.g * level;
      out[i * 3 + 2] = c.pal.b * level;
    }
  },
};
