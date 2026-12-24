import { $, setText } from '../core/dom.js';
import { enter, leave } from '../core/motion.js';

const SHOWN_MS = 4000;
let timer = null;

/** One short line that goes away by itself. */
export function toast(text) {
  const box = $('toast');
  setText(box, text);
  box.hidden = false;
  enter(box, 'translateY(1rem)');
  clearTimeout(timer);
  timer = setTimeout(() => leave(box, 'translateY(0.5rem)'), SHOWN_MS);
}
