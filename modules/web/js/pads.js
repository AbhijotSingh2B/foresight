import { $, onPress } from './dom.js';
import { keyAction } from './keys.js';

const HOLD_PADS = ['strobe', 'blackout'];
const TAP_PADS = ['burst', 'drop'];
const TAP_FLASH_MS = 160;
const NOT_DROP_MS = 10000;

export function createPads({ send, isOnline, onHold = () => {} }) {
  const buttons = Object.fromEntries([...HOLD_PADS, ...TAP_PADS].map((name) => [name, $(`pad-${name}`)]));
  const notDrop = $('not-drop');
  const held = new Set();
  const bar = document.querySelector('.pads');
  if (bar && typeof ResizeObserver === 'function') {
    new ResizeObserver(() => document.documentElement.style.setProperty('--pads-h', `${bar.offsetHeight}px`)).observe(bar);
  }
  const keysDown = new Map();
  let notDropTimer = null;

  function setHeld(pad, on) {
    if (on === held.has(pad)) return;
    if (on && !isOnline()) return;
    if (on) held.add(pad);
    else held.delete(pad);
    buttons[pad].classList.toggle('active', on);
    buttons[pad].setAttribute('aria-pressed', String(on));
    send({ type: 'pad', pad, on });
    onHold([...held]);
  }

  function tapPad(pad) {
    if (!isOnline()) return;
    send({ type: 'pad', pad, on: true });
    buttons[pad].classList.add('active');
    setTimeout(() => buttons[pad].classList.remove('active'), TAP_FLASH_MS);
  }

  function tapTempo() {
    if (isOnline()) send({ type: 'tap' });
  }

  function releaseAll() {
    for (const pad of [...held]) setHeld(pad, false);
    keysDown.clear();
  }

  for (const pad of HOLD_PADS) {
    const button = buttons[pad];
    button.addEventListener('pointerdown', (event) => {
      if (event.button !== 0) return;
      event.preventDefault();
      try {
        button.setPointerCapture(event.pointerId);
      } catch {
        // Capture is best effort; blur and visibility handlers still release.
      }
      setHeld(pad, true);
    });
    button.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' || event.repeat) return;
      event.preventDefault();
      keysDown.set('enter', pad);
      setHeld(pad, true);
    });
    button.addEventListener('keyup', (event) => {
      if (event.key !== 'Enter' || keysDown.get('enter') !== pad) return;
      keysDown.delete('enter');
      setHeld(pad, false);
    });
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
      button.addEventListener(type, () => setHeld(pad, false));
    }
  }
  for (const pad of TAP_PADS) onPress(buttons[pad], () => tapPad(pad));
  onPress($('tap-tempo'), tapTempo);

  for (const element of [...Object.values(buttons), $('tap-tempo')]) {
    element.addEventListener('contextmenu', (event) => event.preventDefault());
  }

  window.addEventListener('keydown', (event) => {
    const action = keyAction(event);
    if (!action) return;
    event.preventDefault();
    if (event.repeat) return;
    if (action.tap) tapTempo();
    else if (action.hold) {
      keysDown.set(event.key.toLowerCase(), action.pad);
      setHeld(action.pad, true);
    } else tapPad(action.pad);
  });
  window.addEventListener('keyup', (event) => {
    const key = event.key.toLowerCase();
    if (!keysDown.has(key)) return;
    setHeld(keysDown.get(key), false);
    keysDown.delete(key);
  });
  window.addEventListener('blur', releaseAll);

  function hideNotDrop() {
    clearTimeout(notDropTimer);
    notDrop.hidden = true;
  }
  notDrop.addEventListener('click', () => {
    send({ type: 'notDrop' });
    hideNotDrop();
  });

  return {
    releaseAll,
    dropHappened() {
      notDrop.hidden = false;
      clearTimeout(notDropTimer);
      notDropTimer = setTimeout(hideNotDrop, NOT_DROP_MS);
    },
    hideNotDrop,
  };
}
