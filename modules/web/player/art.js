import { $ } from '../core/dom.js';
import { SIZE, artUrl } from '../core/cover-colours.js';

/**
 * The song's artwork, fading from one to the next. With none, the pink cover with the music note. Each new cover is
 * copied once to 32 by 32 pixels, which the page's colours come from.
 */
export function createArt({ onPixels = () => {} } = {}) {
  const images = [$('art-a'), $('art-b')];
  const note = $('art-note');
  let front = 0;
  let wanted; // the path asked for last, or null for the note
  let shown = null;
  let token = 0;
  let sampler = null;

  function sample(image) {
    try {
      sampler ??= Object.assign(document.createElement('canvas'), { width: SIZE, height: SIZE });
      const context = sampler.getContext('2d', { willReadFrequently: true });
      context.clearRect(0, 0, SIZE, SIZE);
      context.drawImage(image, 0, 0, SIZE, SIZE);
      return context.getImageData(0, 0, SIZE, SIZE).data;
    } catch {
      return null; // the picture still shows, with the default colours
    }
  }

  function showNote() {
    token++;
    shown = null;
    note.classList.add('on');
    for (const image of images) image.classList.remove('on');
    onPixels(null, null);
  }

  function show(path) {
    const mine = ++token;
    const next = 1 - front;
    const image = images[next];
    image.onload = () => {
      if (mine !== token) return;
      shown = path;
      image.classList.add('on');
      images[front].classList.remove('on');
      note.classList.remove('on');
      front = next;
      onPixels(sample(image), image);
    };
    image.onerror = () => {
      if (mine === token) showNote();
    };
    image.src = path;
  }

  return {
    /** Called with every state; a slow or broken picture is asked for once. */
    apply(song) {
      const path = artUrl(song?.art);
      if (path === wanted) return;
      wanted = path;
      if (path === null) showNote();
      else show(path);
    },
    /** Loads the picture again, also after it failed. */
    again() {
      if (wanted) show(wanted);
    },
    get shown() {
      return shown;
    },
  };
}
