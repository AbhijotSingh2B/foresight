// The colours behind the page, worked out from a 32 by 32 copy of the artwork. Pure functions, no DOM.
export const SIZE = 32;

/** Darkest-needed limit: at this relative luminance the page's muted and error text still has 4.5:1 contrast. */
export const MAX_LUMINANCE = 0.05;

const FALLBACK = ['#35506b', '#1b2733', '#0f1720'];
const HEX = /^#[0-9a-f]{6}$/i;

const toLinear = (v) => {
  const c = v / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};
const toByte = (v) => Math.round(255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055));

/** The artwork's address, or null. Only this server's own /art/ paths are ever loaded. */
export const artUrl = (path) => (typeof path === 'string' && /^\/art\/[\w-]{1,64}$/.test(path) ? path : null);

/** The colours behind the page for each default cover, left to right. */
export const COVER_COLORS = {
  metal: ['#2a50b4', '#2b2e36', '#3a3d45', '#a01f32'],
  circles: ['#1f3fff', '#14141c', '#e8192c'],
  ridge: ['#4a5bb8', '#101018', '#b03444'],
  'ridge-metal': ['#2a50b4', '#2b2e36', '#3a3d45', '#a01f32'],
  bauhaus: ['#1f3fff', '#14141c', '#e8192c'],
  aurora: ['#2a50c8', '#7a2a9a', '#c8223a', '#1496aa'],
};

/** A soft diagonal blend of colours, as RGBA pixels, for songs without artwork. */
export function blendPixels(colors) {
  const list = (Array.isArray(colors) ? colors : []).filter((c) => typeof c === 'string' && HEX.test(c)).slice(0, 4);
  const stops = (list.length ? list : FALLBACK).map((hex) => [1, 3, 5].map((k) => parseInt(hex.slice(k, k + 2), 16)));
  const out = new Uint8ClampedArray(SIZE * SIZE * 4);
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const at = ((x * 0.7 + y * 0.3) / (SIZE - 1)) * (stops.length - 1);
      const a = stops[Math.floor(at)];
      const b = stops[Math.min(stops.length - 1, Math.floor(at) + 1)];
      const mix = at - Math.floor(at);
      const k = (y * SIZE + x) * 4;
      for (let ch = 0; ch < 3; ch++) out[k + ch] = a[ch] + (b[ch] - a[ch]) * mix;
      out[k + 3] = 255;
    }
  }
  return out;
}

// One blur along rows (step 4) or columns (step SIZE * 4), edges repeated.
function blurPass(from, to, alongRows) {
  const reach = 4;
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const k = (y * SIZE + x) * 3;
      for (let ch = 0; ch < 3; ch++) {
        let sum = 0;
        for (let d = -reach; d <= reach; d++) {
          const at = Math.min(SIZE - 1, Math.max(0, (alongRows ? x : y) + d));
          sum += from[(alongRows ? y * SIZE + at : at * SIZE + x) * 3 + ch];
        }
        to[k + ch] = sum / (reach * 2 + 1);
      }
    }
  }
}

/** Blurs RGBA pixels and dims every one to MAX_LUMINANCE, keeping its hue, so text on top stays readable. */
export function backdropPixels(pixels) {
  let a = new Float32Array(SIZE * SIZE * 3);
  let b = new Float32Array(SIZE * SIZE * 3);
  for (let i = 0; i < SIZE * SIZE; i++) {
    const alpha = pixels[i * 4 + 3] / 255; // see-through artwork sits on black
    for (let ch = 0; ch < 3; ch++) a[i * 3 + ch] = toLinear(pixels[i * 4 + ch]) * alpha;
  }
  for (let pass = 0; pass < 4; pass++) {
    blurPass(a, b, pass % 2 === 0);
    [a, b] = [b, a];
  }
  const out = new Uint8ClampedArray(SIZE * SIZE * 4);
  for (let i = 0; i < SIZE * SIZE; i++) {
    const k = i * 3;
    const luminance = 0.2126 * a[k] + 0.7152 * a[k + 1] + 0.0722 * a[k + 2];
    const dim = luminance > MAX_LUMINANCE ? MAX_LUMINANCE / luminance : 1;
    for (let ch = 0; ch < 3; ch++) out[i * 4 + ch] = toByte(a[k + ch] * dim);
    out[i * 4 + 3] = 255;
  }
  return out;
}
