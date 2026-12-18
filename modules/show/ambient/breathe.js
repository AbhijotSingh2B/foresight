import { TAU } from '../util.js';

// Slow breathing: the whole strip swells and falls over 12 s, the colour drifting through the theme.
export default {
  id: 'breathe',
  name: 'Breathing',
  render(out, c) {
    const swell = 0.5 - 0.5 * Math.cos((TAU * c.t) / 12);
    const level = 0.04 + 0.07 * swell;
    for (let i = 0; i < c.n; i++) {
      c.pal.sample(c.t / 90 + c.pos[i] * 0.12);
      out[i * 3] = c.pal.r * level;
      out[i * 3 + 1] = c.pal.g * level;
      out[i * 3 + 2] = c.pal.b * level;
    }
  },
};
