import { lerp, smoothstep, toLinear } from '../util.js';
import { colourAt } from './look.js';

// The classic fill: the strip fills from the centre in the theme colour with a gold rim at the edge.
export default {
  id: 'classic',
  name: 'Classic fill',
  render(out, c) {
    const edge = c.p * 1.1;
    const col = colourAt(c, 0);
    const inside = 0.45 + 0.3 * c.p;
    const kick = Math.pow(1 - c.beatPhase, 3);
    for (let i = 0; i < c.n; i++) {
      const d = c.dist[i];
      const dim = (0.38 + 0.08 * kick) * (0.9 - 0.2 * d) * (1 - 0.5 * c.p);
      const within = 1 - smoothstep(edge - 0.08, edge + 0.08, d);
      const level = lerp(dim, inside + 0.06 * kick, within);
      const off = (d - edge) / 0.05;
      const rim = toLinear(0.4 + 0.6 * c.p) * Math.exp(-off * off) * Math.min(1, c.p * 4);
      const L = toLinear(level);
      for (let ch = 0; ch < 3; ch++) out[i * 3 + ch] = Math.min(1, col[ch] * L * (1 - rim) + c.accent[ch] * rim);
    }
  },
};
