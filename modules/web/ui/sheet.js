import { animate, enter, leave } from '../core/motion.js';

const CLOSE_AFTER = 90; // how far down, or how fast (below), a sheet must be pulled to close
const CLOSE_SPEED = 0.5; // CSS pixels a ms

/** One pop-up: a card beside the player on a PC, a sheet from the bottom on a phone. Both open and close here. */
export function createSheet({ element, handle, isWide, onClose }) {
  let drag = null;
  const away = () => (isWide() ? 'translateY(0.75rem) scale(0.97)' : 'translateY(100%)');

  handle.addEventListener('pointerdown', (event) => {
    if (isWide() || event.button !== 0 || event.target.closest?.('button')) return;
    drag = { from: event.clientY, at: event.timeStamp, by: 0, speed: 0 };
    handle.setPointerCapture(event.pointerId);
  });
  handle.addEventListener('pointermove', (event) => {
    if (!drag) return;
    const by = Math.max(0, event.clientY - drag.from);
    drag.speed = (by - drag.by) / Math.max(1, event.timeStamp - drag.at);
    Object.assign(drag, { by, at: event.timeStamp });
    element.style.transform = `translateY(${by}px)`;
  });
  const drop = () => {
    if (!drag) return;
    const { by, speed } = drag;
    drag = null;
    if (by > CLOSE_AFTER || (speed > CLOSE_SPEED && by > 10)) return onClose();
    element.style.transform = '';
    if (by) animate(element, [{ transform: `translateY(${by}px)` }, { transform: 'none' }], { duration: 260 });
  };
  handle.addEventListener('pointerup', drop);
  handle.addEventListener('pointercancel', drop);

  return {
    open() {
      element.style.transform = '';
      element.hidden = false;
      enter(element, away());
    },
    async close() {
      if (await leave(element, away())) element.style.transform = '';
    },
  };
}
