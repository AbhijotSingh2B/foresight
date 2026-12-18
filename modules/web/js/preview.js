import { COMPARE, joinFrames, layoutStacked, toDisplay, VIEW } from './frames.js';

const MAX_PIXEL_RATIO = 2;
const IDLE_COUNT = 30;
const UNLIT = '#17181c';

function makeCanvas() {
  return document.createElement('canvas');
}

function sizeCanvas(canvas, width, height) {
  const w = Math.max(1, Math.round(width));
  const h = Math.max(1, Math.round(height));
  if (canvas.width !== w) canvas.width = w;
  if (canvas.height !== h) canvas.height = h;
}

// Glow is three blurred copies made by repeated downscaling: no filters, no per-LED gradients.
export class StripView {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.wall = makeCanvas();
    this.bloom = [makeCanvas(), makeCanvas(), makeCanvas()];
    this.width = 0;
    this.height = 0;
    this.ratio = 1;
    this.layout = null;
    this.layoutKey = '';
    this.desk = true;
    this.frame = null;
  }

  resize(cssWidth, cssHeight, ratio) {
    this.ratio = Math.min(ratio || 1, MAX_PIXEL_RATIO);
    this.width = cssWidth;
    this.height = cssHeight;
    sizeCanvas(this.canvas, cssWidth * this.ratio, cssHeight * this.ratio);
    sizeCanvas(this.wall, cssWidth * this.ratio, cssHeight * this.ratio);
    this.bloom.forEach((layer, i) => sizeCanvas(layer, (cssWidth * this.ratio) / 4 ** (i + 1), (cssHeight * this.ratio) / 4 ** (i + 1)));
    this.layout = null;
    this.paintWall();
  }

  paintWall() {
    const { width, height } = this.wall;
    const ctx = this.wall.getContext('2d');
    const deskTop = this.desk ? height * 0.8 : height;
    const wall = ctx.createLinearGradient(0, 0, 0, deskTop);
    wall.addColorStop(0, '#070708');
    wall.addColorStop(1, '#0d0d0f');
    ctx.fillStyle = wall;
    ctx.fillRect(0, 0, width, deskTop);
    ctx.fillStyle = '#050506';
    ctx.fillRect(0, deskTop, width, height - deskTop);
    ctx.fillStyle = 'rgba(255,255,255,0.07)';
    ctx.fillRect(0, deskTop, width, Math.max(1, this.ratio));
  }

  // `rgb` is null for the idle strip shown before any frame arrives.
  draw(rgb, counts) {
    if (!this.width) return;
    const key = counts.join();
    if (!this.layout || this.layoutKey !== key) {
      this.layout = layoutStacked(counts, this.width, this.height);
      this.layoutKey = key;
    }
    const count = this.layout.xs.length;
    const { xs, ys, radius } = this.layout;
    const scale = this.ratio;
    const ctx = this.ctx;
    const [near, mid, far] = this.bloom;

    const nearCtx = near.getContext('2d');
    nearCtx.globalCompositeOperation = 'source-over';
    nearCtx.fillStyle = '#000';
    nearCtx.fillRect(0, 0, near.width, near.height);
    nearCtx.globalCompositeOperation = 'lighter';
    const haze = Math.max(1, (radius * 2.2 * scale) / 4);
    for (let i = 0; i < count; i++) {
      const o = i * 3;
      const r = rgb ? rgb[o] : 0;
      const g = rgb ? rgb[o + 1] : 0;
      const b = rgb ? rgb[o + 2] : 0;
      if (r + g + b < 12) continue;
      nearCtx.fillStyle = `rgb(${r},${g},${b})`;
      nearCtx.fillRect((xs[i] * scale) / 4 - haze / 2, (ys[i] * scale) / 4 - haze / 2, haze, haze);
    }
    for (const [from, to] of [[near, mid], [mid, far]]) {
      const toCtx = to.getContext('2d');
      toCtx.imageSmoothingEnabled = true;
      toCtx.imageSmoothingQuality = 'high';
      toCtx.drawImage(from, 0, 0, to.width, to.height);
    }

    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(this.wall, 0, 0);
    ctx.globalCompositeOperation = 'lighter';
    const w = this.canvas.width;
    const h = this.canvas.height;
    ctx.globalAlpha = 0.85;
    ctx.drawImage(far, 0, 0, w, h);
    ctx.globalAlpha = 0.7;
    ctx.drawImage(mid, 0, 0, w, h);
    ctx.globalAlpha = 0.8;
    ctx.drawImage(near, 0, 0, w, h);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';

    const dot = radius * scale;
    const round = dot >= 3;
    for (let i = 0; i < count; i++) {
      const o = i * 3;
      const r = rgb ? rgb[o] : 0;
      const g = rgb ? rgb[o + 1] : 0;
      const b = rgb ? rgb[o + 2] : 0;
      const x = xs[i] * scale;
      const y = ys[i] * scale;
      ctx.fillStyle = r + g + b < 12 ? UNLIT : `rgb(${r},${g},${b})`;
      if (round) {
        ctx.beginPath();
        ctx.arc(x, y, dot, 0, 6.2832);
        ctx.fill();
        const lift = Math.max(r, g, b) / 255;
        if (lift > 0.35) {
          ctx.fillStyle = `rgba(255,255,255,${(lift * 0.45).toFixed(2)})`;
          ctx.beginPath();
          ctx.arc(x, y, dot * 0.5, 0, 6.2832);
          ctx.fill();
        }
      } else {
        ctx.fillRect(x - dot, y - dot, dot * 2, dot * 2);
      }
    }
  }
}

// Draws only when a frame arrives (or the size changes), at most once per animation frame.
export function createPreview({ canvas, note, frame: frameBox }) {
  const strip = new StripView(canvas);
  const latest = new Map();
  let view = VIEW.simulated;
  let scheduled = false;
  let noteText = '';
  let ledfx = false;

  function render() {
    scheduled = false;
    const shown = view === COMPARE ? Object.values(VIEW).filter((id) => id !== VIEW.ledfx || ledfx) : [view];
    const frames = shown.map((id) => latest.get(id));
    if (frames.every((frame) => !frame)) return strip.draw(null, shown.map(() => IDLE_COUNT));
    const { counts, rgb } = joinFrames(frames);
    strip.draw(rgb, counts);
  }

  function schedule() {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(render);
  }

  function measure() {
    const box = frameBox.getBoundingClientRect();
    if (!box.width || !box.height) return;
    strip.resize(box.width, box.height, window.devicePixelRatio);
    schedule();
  }

  new ResizeObserver(measure).observe(frameBox);
  measure();

  return {
    frame(next) {
      if (view !== COMPARE && next.view !== view) return;
      latest.set(next.view, { count: next.count, rgb: toDisplay(next.rgb) });
      schedule();
    },
    show(next) {
      view = next;
      strip.desk = view !== COMPARE;
      strip.paintWall();
      latest.clear();
      frameBox.classList.toggle('compare', view === COMPARE);
      schedule();
    },
    // The LedFx strip joins Compare only while LedFx is sending.
    setLedfx(active) {
      if (active === ledfx) return;
      ledfx = active;
      if (!active) latest.delete(VIEW.ledfx);
      frameBox.classList.toggle('with-ledfx', active);
      schedule();
    },
    note(text) {
      if (text === noteText) return;
      noteText = text;
      note.textContent = text;
      note.hidden = !text;
    },
  };
}
