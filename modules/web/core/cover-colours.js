import { contrast, hexToRgb, luminance } from './color.js';
// The page's colours, worked out from a 32 by 32 copy of the artwork. Pure functions, no DOM.
export const SIZE = 32;

/** The smallest contrast text and icons in the accent colour may have. */
export const MIN_CONTRAST = 4.5;

const HUES = 24;
const COLOURFUL = 0.012; // average colour strength below which a cover counts as grey
/** The page's plain colours, as in css/tokens.css. `grey` is the accent for a cover without a hue. */
export const PAGE = {
  light: { base: '#f4f4f5', card: '#ffffff', grey: '#111112' },
  dark: { base: '#000000', card: '#1c1c1e', grey: '#f2f2f3' },
};

/** The artwork's address, or null. Only this server's own /art/ paths are ever loaded. */
export const artUrl = (path) => (typeof path === 'string' && /^\/art\/[\w-]{1,64}$/.test(path) ? path : null);

const lum = (hex) => luminance(hexToRgb(hex));
export const contrastOf = (a, b) => contrast(lum(a), lum(b));

function toHsl(r, g, b) {
  const max = Math.max(r, g, b) / 255;
  const min = Math.min(r, g, b) / 255;
  const l = (max + min) / 2;
  const d = max - min;
  if (d === 0) return { h: 0, s: 0, l };
  const s = d / (1 - Math.abs(2 * l - 1));
  const [R, G, B] = [r / 255, g / 255, b / 255];
  const h = max === R ? ((G - B) / d + 6) % 6 : max === G ? (B - R) / d + 2 : (R - G) / d + 4;
  return { h: h * 60, s, l };
}

export function hslHex(h, s, l) {
  const f = (n) => {
    const k = (n + h / 30) % 12;
    return Math.round(255 * (l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1))));
  };
  return `#${[f(0), f(8), f(4)].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}

/** The accent in this hue that reads on the card and the page: darkened (or lightened, in dark) until it does. */
export function readableAccent(h, s, dark) {
  const { base, card, grey } = PAGE[dark ? 'dark' : 'light'];
  const step = dark ? 0.01 : -0.01;
  for (let l = dark ? 0.66 : 0.5; l > 0.05 && l < 0.97; l += step) {
    const hex = hslHex(h, s, l);
    if ([card, base].every((ground) => contrastOf(hex, ground) >= MIN_CONTRAST)) return hex;
  }
  return grey;
}

/** The hue most of the cover's colour is in, or null when the cover is grey. */
export function mainHue(pixels) {
  const bins = Array.from({ length: HUES }, () => ({ weight: 0, x: 0, y: 0, s: 0 }));
  let total = 0;
  let seen = 0;
  for (let i = 0; i < pixels.length; i += 4) {
    if (pixels[i + 3] < 128) continue;
    seen++;
    const { h, s, l } = toHsl(pixels[i], pixels[i + 1], pixels[i + 2]);
    const strength = s * (1 - Math.abs(2 * l - 1));
    // Squared: a small bright shape matters more than a large almost-grey area.
    const weight = strength * strength;
    const bin = bins[Math.floor(h / (360 / HUES)) % HUES];
    bin.weight += weight;
    bin.s += s * weight;
    bin.x += Math.cos((h * Math.PI) / 180) * weight;
    bin.y += Math.sin((h * Math.PI) / 180) * weight;
    total += weight;
  }
  if (!seen || total / seen < COLOURFUL) return null;
  const top = bins.reduce((a, b) => (b.weight > a.weight ? b : a));
  return { h: (Math.atan2(top.y, top.x) * 180 / Math.PI + 360) % 360, s: top.s / top.weight };
}

/** The accent that matches the cover with these RGBA pixels. */
export function coverAccent(pixels, dark = false) {
  const main = mainHue(pixels);
  return main ? readableAccent(main.h, Math.min(0.78, Math.max(0.55, main.s)), dark) : PAGE[dark ? 'dark' : 'light'].grey;
}
