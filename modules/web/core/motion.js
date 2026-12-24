// Every animation on the page starts here, so the reduced-motion setting and the Light mode are obeyed in one place.
// Only transform and opacity move. Starting a new animation on something replaces the one it was in.
const running = new WeakMap();
const calm = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : { matches: false };

const SPRING = 'cubic-bezier(0.22, 1.12, 0.36, 1)';
const GLIDE = 'cubic-bezier(0.32, 0.72, 0, 1)';
const LEAVE = 'cubic-bezier(0.4, 0, 1, 1)';
export const TIMES = { enter: 380, leave: 200, move: 480, fade: 160 };

let light = false;
/** Light mode: nothing animates. */
export const setLight = (on) => { light = on; };
/** 'full', 'calm' (short fades only) or 'none'. */
export const motionLevel = () => (light ? 'none' : calm.matches ? 'calm' : 'full');

/** Runs one animation; resolves when it ends, at once when nothing may move, and also when it is replaced. */
export function animate(element, frames, { duration, easing = GLIDE, keep = false } = {}) {
  running.get(element)?.cancel();
  const level = motionLevel();
  if (level === 'none' || typeof element.animate !== 'function') return Promise.resolve();
  const calmFrames = frames.map(({ opacity }) => ({ opacity: opacity ?? 1 }));
  const animation = element.animate(level === 'calm' ? calmFrames : frames, {
    duration: level === 'calm' ? TIMES.fade : duration, easing: level === 'calm' ? 'linear' : easing, fill: keep ? 'forwards' : 'none',
  });
  running.set(element, animation);
  return animation.finished.catch(() => {});
}

export const enter = (element, from) => animate(element, [{ opacity: 0, transform: from }, { opacity: 1, transform: 'none' }], { duration: TIMES.enter, easing: SPRING });

/** Animates away, then hides. A newer animation on the same thing (it was opened again) wins. */
export async function leave(element, to) {
  const from = getComputedStyle(element).transform;
  const done = animate(element, [{ opacity: 1, transform: from }, { opacity: 0, transform: to }], { duration: TIMES.leave, easing: LEAVE, keep: true });
  const mine = running.get(element);
  await done;
  if (running.get(element) !== mine) return false;
  element.hidden = true;
  mine?.cancel();
  return true;
}

/**
 * Makes a layout change look like movement: notes where things are, lets `change` lay the page out anew, then plays
 * each from its old place to its new one. `scale` ones also grow or shrink.
 */
export function flip(elements, change) {
  if (motionLevel() !== 'full') return change();
  const before = elements.map(({ element }) => element.getBoundingClientRect());
  for (const { element } of elements) running.get(element)?.cancel();
  change();
  elements.forEach(({ element, scale }, i) => {
    const from = before[i];
    const to = element.getBoundingClientRect();
    if (!to.width) return;
    if (!from.width) return enter(element, 'translateY(0.5rem)');
    const ratio = scale ? from.width / to.width : 1;
    const [x, y] = [from.left - to.left, from.top - to.top];
    if (Math.abs(x) < 1 && Math.abs(y) < 1 && Math.abs(ratio - 1) < 0.01) return;
    animate(element, [{ transformOrigin: '0 0', transform: `translate(${x}px, ${y}px) scale(${ratio})` }, { transformOrigin: '0 0', transform: 'none' }], { duration: TIMES.move });
  });
}
