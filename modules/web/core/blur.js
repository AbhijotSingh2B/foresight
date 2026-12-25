const linear = (v) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
export const luminance = (r, g, b) => 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);

/** Softens square RGBA pixels in place: three box blurs, which together look like a real blur. */
export function soften(data, size, radius) {
  const line = new Float32Array(size);
  const pass = (start, step, c) => {
    for (let i = 0; i < size; i++) line[i] = data[start + i * step + c];
    for (let i = 0; i < size; i++) {
      let sum = 0;
      for (let j = i - radius; j <= i + radius; j++) sum += line[Math.min(size - 1, Math.max(0, j))];
      data[start + i * step + c] = sum / (radius * 2 + 1);
    }
  };
  for (let round = 0; round < 3; round++) for (let c = 0; c < 3; c++) for (let i = 0; i < size; i++) {
    pass(i * size * 4, 4, c);
    pass(i * 4, size * 4, c);
  }
}

// How bright a background may be so that the page's text can be read on it (tests/backdrop.test.js).
export const LIMIT = { dark: 0.1, light: 0.6 };
const COLOURFUL = 1.35;

/** Makes a softened cover fit behind text: richer, then darker (dark page) or paler (light page) as far as it must. */
export function fitBehindText(data, dark) {
  for (let i = 0; i < data.length; i += 4) {
    const grey = (data[i] + data[i + 1] + data[i + 2]) / 3;
    for (let c = 0; c < 3; c++) data[i + c] = grey + (data[i + c] - grey) * COLOURFUL;
  }
  const all = [];
  for (let i = 0; i < data.length; i += 4) all.push([data[i], data[i + 1], data[i + 2]]);
  const mixed = (rgb, k) => rgb.map((v) => (dark ? v * k : 255 - (255 - v) * k));
  const fits = (k) => all.every((rgb) => (dark ? luminance(...mixed(rgb, k)) <= LIMIT.dark : luminance(...mixed(rgb, k)) >= LIMIT.light));
  let k = 1;
  while (k > 0.02 && !fits(k)) k -= 0.02;
  all.forEach((rgb, i) => data.set(mixed(rgb, k).map(Math.round), i * 4));
}
