import { make } from '../core/dom.js';
import { fitBehindText, soften } from '../core/blur.js';

const SIZE = 48; // tiny, because it is blurred anyway; the browser stretches it over the page
const RADIUS = 4;

/** The cover as the page's background: a soft, slowly drifting copy, drawn once per song. */
export function createCoverBackdrop() {
  const box = make('div', 'cover-back');
  box.setAttribute('aria-hidden', 'true');
  const layers = [0, 1].map(() => Object.assign(make('canvas'), { width: SIZE, height: SIZE }));
  box.append(...layers);
  document.body.prepend(box);
  let front = 0;
  let image = null;

  function draw() {
    document.documentElement.toggleAttribute('data-cover-back', Boolean(image));
    if (!image) {
      layers.forEach((layer) => layer.classList.remove('on'));
      return;
    }
    const next = layers[1 - front];
    const ctx = next.getContext('2d', { willReadFrequently: true });
    if (!ctx) return;
    ctx.drawImage(image, 0, 0, SIZE, SIZE);
    const picture = ctx.getImageData(0, 0, SIZE, SIZE);
    soften(picture.data, SIZE, RADIUS);
    fitBehindText(picture.data, document.documentElement.dataset.theme === 'dark');
    ctx.putImageData(picture, 0, 0);
    next.classList.add('on');
    layers[front].classList.remove('on');
    front = 1 - front;
  }

  return {
    /** The next cover, or null. The page's colours follow the cover too, and that change is what draws it. */
    set(next) { image = next; },
    draw,
  };
}
