import { TAU } from '../util.js';

// Colour tide: the theme's colours roll along the strip like a slow wave, at an even, very dim level.
export default {
  id: 'tide',
  name: 'Colour tide',
  render(out, c) {
    for (let i = 0; i < c.n; i++) {
      const x = c.pos[i];
      const level = 0.06 + 0.035 * Math.sin(TAU * (x - c.t / 30));
      c.pal.sample(x * 0.5 + c.t / 45);
      out[i * 3] = c.pal.r * level;
      out[i * 3 + 1] = c.pal.g * level;
      out[i * 3 + 2] = c.pal.b * level;
    }
  },
};
