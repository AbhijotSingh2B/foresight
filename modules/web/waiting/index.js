// Delayed mode: shows that a change to the music is on its way, by the seek bar and as a line across the strip.
import { $, setText } from '../core/dom.js';
import { Waiting, changed } from './changes.js';

export function mount(ctx) {
  const note = $('wait-note');
  const line = $('wait-line');
  const waiting = new Waiting();
  let song = null;
  let seenAt = 0;
  let delay = 0;

  function paint(now) {
    const view = waiting.view(now);
    note.hidden = line.hidden = !view;
    if (!view) return;
    setText(note, view.text);
    line.style.transform = `scaleX(${view.share.toFixed(4)})`;
  }

  /** Called for each press on the player's buttons, seek bar or lyrics. */
  ctx.onMedia = () => {
    const now = performance.now();
    waiting.press(now, delay);
    paint(now);
  };

  return {
    state(state) {
      const now = performance.now();
      delay = Number(state.delay?.active) || 0;
      if (!delay) waiting.clear();
      if (changed(song, state.song, (now - seenAt) / 1000)) waiting.see(now, delay);
      song = state.song ?? null;
      seenAt = now;
    },
    online(connection) {
      if (connection === 'live') return;
      song = null;
      waiting.clear();
    },
    tick: paint,
  };
}
