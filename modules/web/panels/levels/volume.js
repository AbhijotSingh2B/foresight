import { $ } from '../../core/dom.js';

// After a touch, the server's older value is ignored this long, so the slider does not jump back.
const HOLD_MS = 1000;

/** The volume of sound that passes through the app (AirPlay, Delayed mode, chosen speakers). Hidden while none does. */
export function createVolume({ send, tall, now = Date.now }) {
  let touched = -Infinity;
  const paint = tall('volume', (value) => {
    touched = now();
    send({ type: 'volume', level: Math.round(value * 100) });
  });
  return {
    /** `info` is state.volume: { level, ready }. */
    apply(info) {
      $('level-volume').hidden = !info?.ready;
      if (info && now() - touched >= HOLD_MS) paint(info.level / 100);
    },
  };
}
