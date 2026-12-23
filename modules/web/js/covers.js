// Default covers for songs without artwork, drawn with the canvas: no images, no build, cheap to draw once per mood.
// Each cover is draw(ctx, size). Drawing is deterministic, so the same cover always looks the same.

function seeded(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const RIDGE_STYLES = {
  // Light lines blue to red on black.
  ink: { back: () => '#08080c', line: [[0, '#6f86ff'], [0.5, '#f4f1ea'], [1, '#ff4458']] },
  // The same lines as polished metal rods on a gunmetal plate: blue and red ends like the metal cover's bars.
  metal: {
    back: (ctx, n) => {
      const g = ctx.createLinearGradient(0, 0, n, n);
      [[0, '#20222a'], [0.3, '#4b4f5a'], [0.55, '#2b2e36'], [1, '#13141a']].forEach(([at, c]) => g.addColorStop(at, c));
      return g;
    },
    line: [[0, '#2a50d0'], [0.14, '#b4bdd2'], [0.4, '#ffffff'], [0.62, '#9aa1b0'], [0.86, '#b4bdd2'], [1, '#c02a40']],
    width: 1.9,
    shadow: 'rgba(0,0,0,0.6)',
  },
};

/** Stacked pulse lines, each row hiding the one above it, in the spirit of a radio-signal plot. */
function ridge(ctx, n, style = RIDGE_STYLES.ink) {
  const rnd = seeded(7);
  const back = style.back(ctx, n);
  ctx.fillStyle = back;
  ctx.fillRect(0, 0, n, n);
  const rows = 30;
  const left = n * 0.16;
  const right = n * 0.84;
  const top = n * 0.2;
  const gap = (n * 0.72) / rows;
  const bumps = Array.from({ length: 9 }, () => ({ at: rnd(), w: 0.015 + rnd() * 0.03, h: rnd() }));
  const grad = ctx.createLinearGradient(left, 0, right, 0);
  for (const [at, color] of style.line) grad.addColorStop(at, color);
  ctx.lineJoin = 'round';
  const lineWidth = Math.max(1, (n / 130) * (style.width ?? 1));
  ctx.lineWidth = lineWidth;
  for (let r = 0; r < rows; r++) {
    const base = top + r * gap;
    const life = 0.35 + 0.65 * Math.sin((r / (rows - 1)) * Math.PI) ** 0.7; // rows near the middle of the stack rise highest
    const path = new Path2D();
    for (let i = 0; i <= 90; i++) {
      const u = i / 90;
      const edge = Math.sin(u * Math.PI) ** 1.6; // quiet at both ends, so the lines look like a signal in a window
      let y = (rnd() - 0.5) * gap * 0.12 * edge;
      for (const b of bumps) y -= b.h * life * gap * 3.1 * Math.exp(-(((u - b.at) / b.w) ** 2)) * edge;
      const x = left + u * (right - left);
      if (i === 0) path.moveTo(x, base + y);
      else path.lineTo(x, base + y);
    }
    const fill = new Path2D(path);
    fill.lineTo(right, base + gap * 2);
    fill.lineTo(left, base + gap * 2);
    ctx.fillStyle = back;
    ctx.fill(fill);
    if (style.shadow) {
      ctx.save();
      ctx.translate(0, lineWidth * 0.9);
      ctx.strokeStyle = style.shadow;
      ctx.stroke(path);
      ctx.restore();
    }
    ctx.strokeStyle = grad;
    ctx.stroke(path);
  }
}

/** Flat shapes in blue, red and cream on near-black: a Bauhaus poster, with fine lines like a record's grooves. */
function bauhaus(ctx, n) {
  ctx.fillStyle = '#0b0b0f';
  ctx.fillRect(0, 0, n, n);
  const u = n / 12;
  ctx.fillStyle = '#1f3fff';
  ctx.fillRect(1 * u, 1 * u, 6 * u, 6 * u);
  ctx.save();
  ctx.beginPath();
  ctx.rect(1 * u, 1 * u, 6 * u, 6 * u);
  ctx.clip();
  ctx.fillStyle = '#f2efe6';
  ctx.beginPath();
  ctx.arc(1 * u, 7 * u, 5 * u, -Math.PI / 2, 0);
  ctx.lineTo(1 * u, 7 * u);
  ctx.fill();
  ctx.restore();
  ctx.fillStyle = '#e8192c';
  ctx.beginPath();
  ctx.arc(7.6 * u, 7.4 * u, 3.6 * u, 0, Math.PI * 2);
  ctx.fill();
  ctx.save();
  ctx.beginPath();
  ctx.arc(7.6 * u, 7.4 * u, 3.6 * u, 0, Math.PI * 2);
  ctx.clip();
  ctx.fillStyle = '#f2efe6';
  ctx.fillRect(1 * u, 1 * u, 6 * u, 6 * u);
  ctx.fillStyle = '#0b0b0f';
  for (let i = 0; i < 9; i++) ctx.fillRect(5 * u + i * 0.62 * u, 5 * u, n / 240, 5 * u);
  ctx.restore();
  ctx.strokeStyle = '#f2efe6';
  ctx.lineWidth = Math.max(1, n / 200);
  for (let i = 1; i <= 5; i++) {
    ctx.beginPath();
    ctx.arc(1 * u, 11 * u, i * 0.55 * u, Math.PI * 1.5, Math.PI * 2);
    ctx.stroke();
  }
  ctx.fillStyle = '#f2efe6';
  ctx.fillRect(8.6 * u, 1 * u, 2.4 * u, n / 90);
  ctx.fillRect(8.6 * u, 1.45 * u, 1.4 * u, n / 90);
}

/** Soft glowing colour fields with a fine ring and a little grain, like a long exposure of stage lights. */
function aurora(ctx, n) {
  const rnd = seeded(21);
  ctx.fillStyle = '#07080d';
  ctx.fillRect(0, 0, n, n);
  ctx.globalCompositeOperation = 'lighter';
  const blobs = [
    [0.28, 0.3, 0.55, '42,80,200'],
    [0.78, 0.35, 0.45, '150,40,170'],
    [0.62, 0.82, 0.6, '200,34,56'],
    [0.2, 0.85, 0.4, '20,150,170'],
  ];
  for (const [x, y, r, rgb] of blobs) {
    const g = ctx.createRadialGradient(x * n, y * n, 0, x * n, y * n, r * n);
    g.addColorStop(0, `rgba(${rgb},0.85)`);
    g.addColorStop(0.55, `rgba(${rgb},0.22)`);
    g.addColorStop(1, `rgba(${rgb},0)`);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, n, n);
  }
  ctx.globalCompositeOperation = 'source-over';
  ctx.strokeStyle = 'rgba(255,255,255,0.55)';
  ctx.lineWidth = Math.max(1, n / 160);
  ctx.beginPath();
  ctx.arc(n / 2, n / 2, n * 0.27, 0, Math.PI * 2);
  ctx.stroke();
  ctx.strokeStyle = 'rgba(255,255,255,0.18)';
  ctx.beginPath();
  ctx.arc(n / 2, n / 2, n * 0.34, 0, Math.PI * 2);
  ctx.stroke();
  for (let i = 0; i < n * 2; i++) {
    ctx.fillStyle = `rgba(255,255,255,${(0.03 + rnd() * 0.06).toFixed(3)})`;
    ctx.fillRect(rnd() * n, rnd() * n, Math.max(1, n / 256), Math.max(1, n / 256));
  }
}

/** Every cover drawn here, by id. The metal photo and the SVG circles are separate layers on the page. */
export const COVERS = {
  ridge: (ctx, n) => ridge(ctx, n, RIDGE_STYLES.ink),
  'ridge-metal': (ctx, n) => ridge(ctx, n, RIDGE_STYLES.metal),
  bauhaus,
  aurora,
};

/** Which default covers suit each mood group. Several each, so different songs look different. */
export const COVER_SETS = {
  calm: ['metal', 'ridge', 'ridge-metal', 'aurora'],
  lively: ['circles', 'bauhaus'],
};

/** One cover of the mood group's set, the same for the same song key (a title, say), so a song keeps its cover. */
export function coverFor(group, key = '') {
  const set = COVER_SETS[group] ?? COVER_SETS.calm;
  let h = 5381;
  for (const ch of String(key ?? '')) h = (Math.imul(h, 33) + ch.charCodeAt(0)) >>> 0;
  return set[h % set.length];
}
