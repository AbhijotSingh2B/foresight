import { $ } from './dom.js';
import { COVER_COLORS, SIZE, artUrl, backdropPixels, blendPixels } from './art-colors.js';
import { COVERS, coverFor } from './covers.js';

const LIVELY = ['groove', 'build', 'drop'];
const COVER_HOLD_MS = 6000;

const GEN_SIZE = 360; // pixels of the drawn covers: sharp at 15 rem on a phone or a laptop, drawn only when the cover changes

/** Picks the mood group of the default cover: 'calm' when silent or calm, 'lively' when not, with at least 6 s between swaps. */
export function coverPicker(now = () => performance.now()) {
  let group = 'calm';
  let since = -Infinity;
  return (moment) => {
    const next = LIVELY.includes(moment) ? 'lively' : 'calm';
    if (next !== group && now() - since >= COVER_HOLD_MS) {
      group = next;
      since = now();
    }
    return group;
  };
}

// The song's artwork, and a soft backdrop in its colours behind the top of the page.
// Everything happens when the song (or the default cover, with no artwork) changes: the artwork is drawn once to a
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
  let cover = 'metal'; // the default cover in use
  let group = 'calm'; // the mood group it is chosen from
  let songKey = ''; // title and artist: the same song keeps the same default cover
  const generated = $('art-gen');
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

  /** Chooses the default cover for the mood and the song, and draws it when it is one of the canvas covers. */
  function chooseCover() {
    const next = coverFor(group, songKey);
    if (next === cover) return false;
    cover = next;
    paintCover();
    return true;
  }

  function paintCover() {
    placeholder.dataset.cover = cover;
    const draw = COVERS[cover];
    const ctx = draw ? generated.getContext?.('2d') : null;
    if (!ctx) return;
    if (generated.width !== GEN_SIZE) {
      generated.width = GEN_SIZE;
      generated.height = GEN_SIZE;
    }
    draw(ctx, GEN_SIZE);
  }

  function showPlaceholder() {
    shown = null;
    token++;
    placeholder.classList.add('on');
    for (const img of imgs) img.classList.remove('on');
    tile.dataset.art = 'none';
    paintBackdrop(blendPixels(COVER_COLORS[cover]));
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
      paintBackdrop(pixels ?? blendPixels(COVER_COLORS[cover]));
      frontImg = next;
    };
    img.onerror = () => {
      if (mine === token) showPlaceholder();
    };
    img.src = path;
  }

  paintCover();
  showPlaceholder();

  return {
    /** Called with every state; does work only when the artwork path changes, so a slow or broken image is asked for once. */
    apply(song) {
      songKey = song ? `${song.title ?? ''}|${song.artist ?? ''}` : '';
      if (chooseCover() && shown === null) paintBackdrop(blendPixels(COVER_COLORS[cover]));
      const path = artUrl(song?.art);
      if (path === wanted) return;
      wanted = path;
      if (path === null) showPlaceholder();
      else load(path);
    },
    /** The show's mood, with every state; it chooses which default cover shows while there is no artwork. */
    setMood(moment) {
      group = pickCover(moment);
      if (chooseCover() && shown === null) paintBackdrop(blendPixels(COVER_COLORS[cover]));
    },
    get shown() {
      return shown;
    },
  };
}
