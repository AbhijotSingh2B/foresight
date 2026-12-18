const HEX = /^#[0-9a-f]{6}$/i;
const NEUTRAL = '#c8c8d0';
const LIGHTNESS = 0.66;
const MAX_SATURATION = 0.55;

export const isHex = (value) => typeof value === 'string' && HEX.test(value);

function toHsl(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  if (d === 0) return { h: 0, s: 0, l };
  const s = d / (1 - Math.abs(2 * l - 1));
  let h;
  if (max === r) h = ((g - b) / d + 6) % 6;
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return { h: h * 60, s, l };
}

function fromHsl(h, s, l) {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  const [r, g, b] = [[c, x, 0], [x, c, 0], [0, c, x], [0, x, c], [x, 0, c], [c, 0, x]][Math.floor(h / 60) % 6];
  return [r, g, b].map((v) => Math.round((v + m) * 255));
}

// A calm, readable accent from the most colourful swatch of a theme.
export function accentFor(colors) {
  const valid = (colors ?? []).filter(isHex);
  if (valid.length === 0) return { hex: NEUTRAL, rgb: [200, 200, 208] };
  const strongest = valid.map(toHsl).sort((a, b) => b.s - a.s)[0];
  const saturation = strongest.s === 0 ? 0 : Math.min(strongest.s, MAX_SATURATION);
  const rgb = fromHsl(strongest.h, saturation, LIGHTNESS);
  return { hex: `#${rgb.map((v) => v.toString(16).padStart(2, '0')).join('')}`, rgb };
}

export function contrastOnDark(rgb, background = [10, 10, 11]) {
  const lum = ([r, g, b]) => {
    const [lr, lg, lb] = [r, g, b].map((v) => {
      const c = v / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * lr + 0.7152 * lg + 0.0722 * lb;
  };
  return (lum(rgb) + 0.05) / (lum(background) + 0.05);
}

const DARK_TEXT = '#0b0c0e';
const LIGHT_TEXT = '#ffffff';

export const hexToRgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

export function luminance([r, g, b]) {
  const [lr, lg, lb] = [r, g, b].map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * lr + 0.7152 * lg + 0.0722 * lb;
}

export const contrast = (a, b) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);

// Text that sits on the accent: dark or white, whichever reads better.
export function onAccent(hex) {
  const lum = luminance(hexToRgb(hex));
  return contrast(lum, luminance(hexToRgb(DARK_TEXT))) >= contrast(lum, 1) ? DARK_TEXT : LIGHT_TEXT;
}
