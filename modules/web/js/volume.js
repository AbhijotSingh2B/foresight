// The volume of the sound that passes through the app (AirPlay, Delayed mode, chosen speakers).
import { $, setText } from './dom.js';

// After a touch, the server's older value is ignored this long, so the thumb does not jump back.
const HOLD_MS = 1000;

export function createVolume({ send, now = Date.now }) {
  const row = $('volume-row');
  const slider = $('volume');
  const value = $('volume-value');
  let touched = -Infinity;

  function paint(level) {
    slider.style.setProperty('--p', `${level}%`);
    setText(value, `${level}%`);
  }

  slider.addEventListener('input', () => {
    const level = Number(slider.value);
    touched = now();
    paint(level);
    send({ type: 'volume', level });
  });

  return {
    /** `info` is state.volume: { level, ready }. */
    apply(info) {
      row.hidden = !info?.ready;
      if (!info || now() - touched < HOLD_MS) return;
      slider.value = String(info.level);
      paint(info.level);
    },
  };
}
