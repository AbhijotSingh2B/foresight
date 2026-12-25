// Three dots that fill while nothing is sung, as long as the gap lasts.
import { make } from '../core/dom.js';

export function dotsRow() {
  const row = make('li', 'lyric-dots');
  row.setAttribute('aria-label', 'No words for a moment');
  for (let i = 0; i < 3; i++) row.append(make('span', 'dot'));
  return row;
}

/** Fills the dots for where the song is between `from` and `until`. */
export function fillDots(row, { at, until }, seconds) {
  const done = Math.min(1, Math.max(0, (seconds - at) / (until - at)));
  [...row.children].forEach((dot, i) => {
    dot.style.opacity = String(Math.round((0.25 + 0.75 * Math.min(1, Math.max(0, done * 3 - i))) * 100) / 100);
  });
}
