import { frac } from './util.js';

const THEME_DEFS = [
  ['neon', 'Neon', ['#ff00d0', '#00e5ff', '#7a00ff', '#39ff14']],
  ['sunset', 'Sunset', ['#ff3d00', '#ff9100', '#ff2e63', '#8e24aa']],
  ['ocean', 'Ocean', ['#00e5ff', '#0066ff', '#00ffa8', '#2b00ff']],
  ['fire', 'Fire', ['#ff1a00', '#ff6a00', '#ffb300', '#b00020']],
  ['forest', 'Forest', ['#00ff4c', '#9dff00', '#00b894', '#0b8a3a']],
  ['candy', 'Candy', ['#ff4fa3', '#ffd23f', '#3ee6ff', '#b967ff']],
  ['aurora', 'Aurora', ['#00ff99', '#00c3ff', '#8a2be2', '#ff2bd6']],
  ['ice', 'Ice', ['#00d0ff', '#5a9bff', '#7fd8ff', '#8a7bff']],
  ['mono', 'Mono', ['#ffffff', '#b8c7ff', '#5f73ff']],
  // Auto is not a palette of its own: the show picks one of the themes above per song and part (auto-theme.js).
  // These colours are what shows until it has picked.
  ['auto', 'Auto', ['#ff00d0', '#00e5ff', '#ffb300', '#00ff99']],
];

export const THEMES = THEME_DEFS.map(([id, name, colors]) => ({ id, name, colors }));

export const DEFAULT_SETTINGS = {
  system: 'concert',
  theme: 'neon',
  brightness: 0.8,
  energy: 0.6,
  strobeMode: 'full',
  strobePower: 1,
  autoStrobe: true,
  effect: 'auto',
  strobePattern: 'auto',
  strobeSteps: 'x...x...x...x...',
};

// Presets set the look of the show and never the system.
export const PRESETS = [
  { id: 'warm', name: 'Warm', settings: { theme: 'sunset', brightness: 0.6, energy: 0.8, strobeMode: 'full', strobePower: 1, autoStrobe: true, effect: 'auto' } },
  { id: 'party', name: 'Party', settings: { theme: 'neon', brightness: 0.85, energy: 0.7, strobeMode: 'soft', strobePower: 1, autoStrobe: true, effect: 'auto' } },
  { id: 'chill', name: 'Chill', settings: { theme: 'ocean', brightness: 0.6, energy: 0.2, strobeMode: 'off', strobePower: 0.6, autoStrobe: false, effect: 'auto' } },
  { id: 'festival', name: 'Festival', settings: { theme: 'aurora', brightness: 1, energy: 1, strobeMode: 'full', strobePower: 1, autoStrobe: true, effect: 'auto' } },
  { id: 'movie', name: 'Movie', settings: { theme: 'sunset', brightness: 0.35, energy: 0.15, strobeMode: 'off', strobePower: 0.4, autoStrobe: false, effect: 'auto' } },
];

const srgbToLinear = (c) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));

// Colours blend in linear light. sample() leaves its result in r, g, b so the
// per-LED loops never allocate.
export class Palette {
  constructor() {
    this.size = 0;
    this.linear = new Float32Array(0);
    this.r = 0;
    this.g = 0;
    this.b = 0;
  }

  setColors(hexColors) {
    this.size = hexColors.length;
    this.linear = new Float32Array(this.size * 3);
    hexColors.forEach((hex, i) => {
      for (let ch = 0; ch < 3; ch++) {
        this.linear[i * 3 + ch] = srgbToLinear(parseInt(hex.slice(1 + ch * 2, 3 + ch * 2), 16) / 255);
      }
    });
  }

  // Becomes `from` (k = 0) .. `to` (k = 1), both { linear, size }. The size ends as `to`'s.
  blend(from, to, k) {
    if (this.linear.length !== to.size * 3) this.linear = new Float32Array(to.size * 3);
    this.size = to.size;
    for (let i = 0; i < to.size; i++) {
      for (let ch = 0; ch < 3; ch++) {
        const a = from.linear[(i % from.size) * 3 + ch];
        const b = to.linear[i * 3 + ch];
        this.linear[i * 3 + ch] = a + (b - a) * k;
      }
    }
  }

  sample(x) {
    const pos = frac(x) * this.size;
    const i = Math.floor(pos);
    const f = pos - i;
    const a = i * 3;
    const b = ((i + 1) % this.size) * 3;
    const lin = this.linear;
    this.r = lin[a] + (lin[b] - lin[a]) * f;
    this.g = lin[a + 1] + (lin[b + 1] - lin[a + 1]) * f;
    this.b = lin[a + 2] + (lin[b + 2] - lin[a + 2]) * f;
  }
}
