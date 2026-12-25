// The still parts of the "Realistic strip" look: dark boards that run on past both ends of the bar, with one unlit LED
// after another. Drawn once per size or LED count onto an offscreen canvas; preview.js adds the live colours.
const SIDE = 1.45; // an LED's side, for its radius
const LARGEST = 20;
export const packageSide = (radius) => Math.max(2, radius * SIDE);
// Above this density an LED is under about 4 px: draw flat squares, nothing per LED that is costly.
export const SIMPLE_BELOW = 4;
export const isSimple = (radius) => packageSide(radius) < SIMPLE_BELOW;
const BOARD = [[0, '#202126'], [0.12, '#17181c'], [1, '#101114']];
const PACKAGE = '#2c2e34';
const WINDOW = '#1d1e23';
const ROW_GAP = 4; // between two boards

/** The outline of one LED, for the art and for its light. */
export function packagePath(ctx, x, y, side) {
  ctx.beginPath();
  ctx.roundRect(x - side / 2, y - side / 2, side, side, side * 0.22);
}

/**
 * Spreads each strip's LEDs over the whole width, makes them as large as that leaves room for, and lays its rows close
 * together in the middle of its band. Changes xs and ys; returns { radius, room }: the LED size and the height of a row.
 */
export function fillWidth({ xs, ys }, counts, width, height, pad = 6) {
  const band = height / counts.length;
  let from = 0;
  let pitch = Infinity;
  let room = Infinity;
  const rowOf = [];
  counts.forEach((count) => {
    const own = xs.subarray(from, from + count);
    const rows = [...new Set(ys.subarray(from, from + count))].sort((a, b) => a - b);
    const before = count > 1 ? Math.abs(own[1] - own[0]) : width;
    const left = Math.min(...own) - before / 2;
    const stretch = (width - pad * 2) / (Math.max(...own) + before / 2 - left);
    for (let i = 0; i < count; i++) {
      own[i] = pad + (own[i] - left) * stretch;
      rowOf.push(rows.indexOf(ys[from + i]) - (rows.length - 1) / 2);
    }
    pitch = Math.min(pitch, before * stretch);
    room = Math.min(room, band / rows.length);
    from += count;
  });
  const side = Math.min(pitch * 0.74, room * 0.5, LARGEST);
  room = Math.min(room, side * 2.2 + ROW_GAP);
  let i = 0;
  counts.forEach((count, s) => {
    for (const end = i + count; i < end; i++) ys[i] = band * (s + 0.5) + rowOf[i] * room;
  });
  return { radius: side / SIDE, room };
}

// `scene`: { width, height, xs, ys, radius, room, wall } in CSS pixels; the context is already scaled for the pixel ratio.
export function paintStrips(ctx, { width, height, xs, ys, radius, room, wall }) {
  ctx.fillStyle = wall;
  ctx.fillRect(0, 0, width, height);
  const side = packageSide(radius);
  const tall = Math.max(side, Math.min(side * 1.9, room - ROW_GAP));
  for (const y of new Set(ys)) {
    const shade = ctx.createLinearGradient(0, y - tall / 2, 0, y + tall / 2);
    BOARD.forEach(([at, colour]) => shade.addColorStop(at, colour));
    ctx.fillStyle = shade;
    ctx.fillRect(0, y - tall / 2, width, tall);
  }
  const flat = isSimple(radius);
  for (let i = 0; i < xs.length; i++) {
    ctx.fillStyle = PACKAGE;
    if (flat) {
      ctx.fillRect(xs[i] - side / 2, ys[i] - side / 2, side, side);
      continue;
    }
    packagePath(ctx, xs[i], ys[i], side);
    ctx.fill();
    ctx.fillStyle = WINDOW;
    ctx.beginPath();
    ctx.arc(xs[i], ys[i], side * 0.3, 0, Math.PI * 2);
    ctx.fill();
  }
}
