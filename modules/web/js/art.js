import { $ } from './dom.js';
import { SIZE, artUrl, backdropPixels, themePixels } from './art-colors.js';

const LIVELY = ['groove', 'build', 'drop'];
const COVER_HOLD_MS = 6000;

/** Picks the default cover by mood: metal when silent or calm, circles when lively, with at least 6 s between swaps. */
export function coverPicker(now = () => performance.now()) {
  let cover = 'metal';
  let since = -Infinity;
  return (moment) => {
    const next = LIVELY.includes(moment) ? 'circles' : 'metal';
    if (next !== cover && now() - since >= COVER_HOLD_MS) {
      cover = next;
      since = now();
    }
    return cover;
  };
}

// The song's artwork, and a soft backdrop in its colours behind the top of the page.
// Everything happens when the song (or the light theme, with no artwork) changes: the artwork is drawn once to a
// 32 by 32 canvas and the browser scales that up. Nothing is redrawn per frame, and there is no CSS blur.
export function createArt() {
  const tile = $('art');
  const placeholder = $('art-ph');
  const imgs = [$('art-a'), $('art-b')];
  const canvases = [$('backdrop-a'), $('backdrop-b')];
  let frontImg = 0; // index of the visible image
  let frontCanvas = 0; // index of the visible backdrop
  let wanted = null; // the art path asked for last (loading, on screen or failed), or null for the placeholder
  let shown = null; // the art path on screen, or null for the placeholder
  let theme = [];
  let token = 0;
  let sampler = null;
  const pickCover = coverPicker();

  const fresh = () => {
    if (!sampler && typeof document.createElement === 'function') {
      sampler = document.createElement('canvas');
      sampler.width = SIZE;
      sampler.height = SIZE;
    }
    return sampler;
  };

  function paintBackdrop(pixels) {
    if (typeof ImageData !== 'function') return;
    const next = 1 - frontCanvas;
    const ctx = canvases[next].getContext('2d');
    ctx.putImageData(new ImageData(backdropPixels(pixels), SIZE, SIZE), 0, 0);
    canvases[next].classList.add('on');
    canvases[frontCanvas].classList.remove('on');
    frontCanvas = next;
  }

  function showPlaceholder() {
    shown = null;
    token++;
    placeholder.classList.add('on');
    for (const img of imgs) img.classList.remove('on');
    tile.dataset.art = 'none';
    paintBackdrop(themePixels(theme));
  }

  function samplePixels(img) {
    const canvas = fresh();
    const ctx = canvas?.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0, SIZE, SIZE);
    return ctx.getImageData(0, 0, SIZE, SIZE).data;
  }

  function load(path) {
    const mine = ++token;
    const next = 1 - frontImg;
    const img = imgs[next];
    img.onload = () => {
      if (mine !== token) return;
      let pixels = null;
      try {
        pixels = samplePixels(img);
      } catch {
        pixels = null;
      }
      shown = path;
      img.hidden = false;
      img.classList.add('on');
      imgs[frontImg].classList.remove('on');
      placeholder.classList.remove('on');
      tile.dataset.art = 'yes';
      paintBackdrop(pixels ?? themePixels(theme));
      frontImg = next;
    };
    img.onerror = () => {
      if (mine === token) showPlaceholder();
    };
    img.src = path;
  }

  showPlaceholder();

  return {
    /** Called with every state; does work only when the artwork path changes, so a slow or broken image is asked for once. */
    apply(song) {
      const path = artUrl(song?.art);
      if (path === wanted) return;
      wanted = path;
      if (path === null) showPlaceholder();
      else load(path);
    },
    /** The show's mood, with every state; it chooses which default cover shows while there is no artwork. */
    setMood(moment) {
      const cover = pickCover(moment);
      if (placeholder.dataset.cover !== cover) placeholder.dataset.cover = cover;
    },
    /** The light theme's colours: the backdrop follows them while there is no artwork (the default cover keeps its own). */
    setTheme(colors) {
      const key = JSON.stringify(colors ?? []);
      if (key === JSON.stringify(theme)) return;
      theme = Array.isArray(colors) ? colors : [];
      if (shown === null) paintBackdrop(themePixels(theme));
    },
    get shown() {
      return shown;
    },
  };
}
