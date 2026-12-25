import { contrast, hexToRgb, luminance } from './color.js';
// The page's plain colours, accents that read on them, and the artwork's address. Pure functions, no DOM.
export const SIZE = 32;

/** The smallest contrast text and icons in the accent colour may have. */
export const MIN_CONTRAST = 4.5;

/** The page's plain colours, as in css/tokens.css. */
export const PAGE = {
  light: { base: '#f4f4f5', card: '#ffffff' },
  dark: { base: '#000000', card: '#1c1c1e' },
};

/** The artwork's address, or null. Only this server's own /art/ paths are ever loaded. */
export const artUrl = (path) => (typeof path === 'string' && /^\/art\/[\w-]{1,64}$/.test(path) ? path : null);

const lum = (hex) => luminance(hexToRgb(hex));
export const contrastOf = (a, b) => contrast(lum(a), lum(b));

export function hslHex(h, s, l) {
  const f = (n) => {
    const k = (n + h / 30) % 12;
    return Math.round(255 * (l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1))));
  };
  return `#${[f(0), f(8), f(4)].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}

/** The accent in this hue that reads on the card and the page: darkened (or lightened, in dark) until it does. */
export function readableAccent(h, s, dark) {
  const { base, card } = PAGE[dark ? 'dark' : 'light'];
  const step = dark ? 0.01 : -0.01;
  for (let l = dark ? 0.66 : 0.5; l > 0.05 && l < 0.97; l += step) {
    const hex = hslHex(h, s, l);
    if ([card, base].every((ground) => contrastOf(hex, ground) >= MIN_CONTRAST)) return hex;
  }
  return dark ? '#ffffff' : '#111112';
}
