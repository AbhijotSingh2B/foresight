// Where the words are scrolled to. The song moves them, until the listener scrolls: then they stay put for a while.
import { animate, enter, leave } from '../core/motion.js';

const REST_MS = 5000; // how long after the last scroll the words follow the song again
const MOVE_MS = 600;
const LONGEST_MS = 1100;
const BACK = 'cubic-bezier(0.5, 0, 0.15, 1)'; // starts softly: from far away the usual quick start looks like a jump

/** How long a move of `distance` pixels takes: a far one a little longer, so it can be followed by eye. */
export const glideTime = (distance) => Math.min(LONGEST_MS, MOVE_MS + Math.abs(distance) / 4);

/** How far down a running move still draws the words, in pixels. */
const drawnOffset = (element) => Number(/^matrix\(.*,\s*([-\d.e]+)\)$/.exec(getComputedStyle(element).transform)?.[1]) || 0;

/**
 * `target()` says where the song is, as a scroll position. `onBrowse(on)` hears when the listener takes over and
 * when the song does again.
 */
export function createLyricScroll({ scroller, track, back, target, onBrowse }) {
  let browsing = false;
  let returning = false; // on the way back to the song
  let expected = 0; // where the song last put the words; anywhere else means someone scrolled
  let timer = null;

  function place(glide, easing) {
    const from = scroller.scrollTop;
    const offset = drawnOffset(track);
    scroller.scrollTop = target();
    expected = scroller.scrollTop;
    const distance = expected - from + offset;
    const frames = glide && Math.abs(distance) >= 1 ? [{ transform: `translateY(${distance}px)` }, { transform: 'none' }] : null;
    return animate(track, frames ?? [{ transform: 'none' }], { duration: frames ? glideTime(distance) : 0, easing });
  }

  function release() {
    clearTimeout(timer);
    if (!browsing) return false;
    browsing = false;
    if (back.contains(document.activeElement)) scroller.focus({ preventScroll: true });
    leave(back, 'translateY(0.5rem) scale(0.96)');
    return true;
  }

  /** Gives the words back to the song. The other lines stay on show until the move is over. */
  async function resume() {
    if (!release()) return;
    returning = true;
    await place(true, BACK);
    returning = false;
    if (browsing) return;
    onBrowse(false);
    place(true); // the song may have moved on a line meanwhile
  }

  scroller.addEventListener('scroll', () => {
    if (scroller.dataset.follows !== 'true') return;
    if (!browsing && Math.abs(scroller.scrollTop - expected) < 2) return;
    clearTimeout(timer);
    timer = setTimeout(resume, REST_MS);
    if (browsing) return;
    browsing = true;
    back.hidden = false;
    enter(back, 'translateY(0.75rem) scale(0.96)');
    onBrowse(true);
  }, { passive: true });
  back.addEventListener('click', resume);

  return {
    resume,
    /** Moves to the song's place, unless the listener is looking around or already on the way there. */
    follow({ glide = true } = {}) {
      if (!browsing && !(returning && glide)) place(glide);
    },
    /** New words, or none on screen: at once, from the start. `follows` is false for words without times. */
    reset(follows) {
      if (release()) onBrowse(false);
      scroller.dataset.follows = String(follows);
      scroller.scrollTop = 0;
      expected = 0;
    },
  };
}
