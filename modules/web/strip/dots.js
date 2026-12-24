const DOT = 9; // CSS pixels: the size in the design, smaller only when the LEDs would touch
const FULLEST = 0.82; // of the space one LED has
const EDGE = 12;

/** How many LEDs one dot stands for, so that a long strip still shows separate dots. */
export const ledsPerDot = (count, width) => Math.max(1, Math.ceil((count * 4) / Math.max(1, width - EDGE * 2)));

/** A dot's colour on the light card: the LED's hue at full strength, as solid as the LED is bright. */
export function dotColour(rgb, from, leds) {
  let [r, g, b] = [0, 0, 0];
  for (let i = from; i < from + leds; i++) {
    r += rgb[i * 3];
    g += rgb[i * 3 + 1];
    b += rgb[i * 3 + 2];
  }
  const top = Math.max(r, g, b);
  if (!top) return null;
  const strength = Math.min(1, top / leds / 255);
  return { r: Math.round((r / top) * 255), g: Math.round((g / top) * 255), b: Math.round((b / top) * 255), a: Math.round(strength * 100) / 100 };
}

/** The Dots look: a row of dots per strip on the card, nothing else. `unlit` is the colour of a dark LED. */
export function drawDots(ctx, { rgb, counts, width, height, ratio, unlit }) {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalCompositeOperation = 'source-over';
  ctx.globalAlpha = 1;
  ctx.clearRect(0, 0, width * ratio, height * ratio);
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  const band = height / counts.length;
  let first = 0;
  counts.forEach((count, row) => {
    const leds = ledsPerDot(count, width);
    const dots = Math.ceil(count / leds);
    const pitch = (width - EDGE * 2) / dots;
    const radius = Math.min(DOT, pitch * FULLEST) / 2;
    const y = band * (row + 0.5);
    for (let i = 0; i < dots; i++) {
      const from = first + i * leds;
      const x = EDGE + pitch * (i + 0.5);
      const colour = rgb && dotColour(rgb, from, Math.min(leds, first + count - from));
      ctx.beginPath();
      ctx.arc(x, y, radius, 0, 6.2832);
      ctx.fillStyle = unlit;
      ctx.fill();
      if (!colour) continue;
      ctx.fillStyle = `rgba(${colour.r},${colour.g},${colour.b},${colour.a})`;
      ctx.fill();
    }
    first += count;
  });
}
