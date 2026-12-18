export const TAU = Math.PI * 2;

export const clamp01 = (v) => (v > 0 ? (v < 1 ? v : 1) : 0);
export const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export const frac = (x) => x - Math.floor(x);
export const finiteOr = (v, fallback) => (Number.isFinite(v) ? v : fallback);

export function smoothstep(a, b, x) {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
}

// Effects think in perceived brightness; LEDs want linear light.
export const toLinear = (perceived) => Math.pow(clamp01(perceived), 2.2);

export function makeRandom(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
