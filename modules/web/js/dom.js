export const $ = (id) => document.getElementById(id);

export function setText(element, text) {
  if (element.textContent !== text) element.textContent = text;
}

export function make(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

// Instant on touch and mouse; Enter/Space on a focused button arrives as a click with no pointer.
export function onPress(element, handler) {
  element.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    event.preventDefault();
    handler();
  });
  element.addEventListener('click', (event) => {
    if (event.detail === 0) handler();
  });
}
