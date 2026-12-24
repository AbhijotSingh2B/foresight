import { setText } from '../core/dom.js';

/** Paints a range input's filled part and its value text. `text` turns the value into words. */
export function sliderPainter(input, output, text) {
  return (value) => {
    input.value = value;
    const [min, max] = [Number(input.min) || 0, Number(input.max) || 1];
    input.style.setProperty('--fill', `${max > min ? ((value - min) / (max - min)) * 100 : 100}%`);
    if (output) setText(output, text(value));
  };
}

/** Lets a tall slider be dragged up and down; its hidden range input keeps the keyboard and the screen reader working. */
export function dragVertically(track, input) {
  const move = (event) => {
    const box = track.getBoundingClientRect();
    input.value = String(Math.min(1, Math.max(0, 1 - (event.clientY - box.top) / box.height)));
    input.dispatchEvent(new Event('input', { bubbles: true }));
  };
  track.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    event.preventDefault();
    track.setPointerCapture(event.pointerId);
    input.focus({ preventScroll: true });
    move(event);
  });
  track.addEventListener('pointermove', (event) => {
    if (track.hasPointerCapture(event.pointerId)) move(event);
  });
}
