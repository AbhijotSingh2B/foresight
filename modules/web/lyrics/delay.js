// The lyrics delay: moves the words earlier or later, for this song and for every song.
import { $, setText } from '../core/dom.js';

const STEP_MS = 250;
const LIMIT_MS = 10_000;

export const delayText = (ms) => (ms ? `${Math.abs(ms / 1000).toFixed(2)} s ${ms > 0 ? 'later' : 'earlier'}` : 'On time');

export function createLyricsDelay({ send }, box) {
  const toggle = $('lyric-delay');
  const menu = $('lyric-delay-menu');
  const values = { song: 0, all: 0 };

  function draw() {
    for (const scope of ['song', 'all']) setText($(`lyric-delay-${scope}`), delayText(values[scope]));
    toggle.dataset.moved = String(Boolean(values.song || values.all));
  }

  function set(scope, ms) {
    values[scope] = Math.max(-LIMIT_MS, Math.min(LIMIT_MS, ms));
    send({ type: 'lyricsShift', scope, ms: values[scope] });
    draw();
  }

  function open(on) {
    menu.hidden = !on;
    toggle.setAttribute('aria-expanded', String(on));
    box.dataset.open = String(on);
  }

  toggle.addEventListener('click', () => open(menu.hidden));
  menu.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    event.stopPropagation();
    open(false);
    toggle.focus();
  });
  for (const scope of ['song', 'all']) {
    $(`lyric-delay-${scope}-earlier`).addEventListener('click', () => set(scope, values[scope] - STEP_MS));
    $(`lyric-delay-${scope}-later`).addEventListener('click', () => set(scope, values[scope] + STEP_MS));
  }
  $('lyric-delay-reset').addEventListener('click', () => {
    set('song', 0);
    set('all', 0);
  });
  draw();

  return {
    /** The whole delay in milliseconds, positive is later. */
    get total() {
      return values.song + values.all;
    },
    follow(scope, ms) {
      if (!Number.isFinite(ms) || ms === values[scope]) return;
      values[scope] = ms;
      draw();
    },
    offer(on) {
      toggle.hidden = !on;
      if (!on) open(false);
    },
    close: () => open(false),
  };
}
