const SHORTCUTS = {
  ' ': { pad: 'strobe', hold: true },
  b: { pad: 'blackout', hold: true },
  c: { pad: 'burst' },
  d: { pad: 'drop' },
  t: { tap: true },
};

export const TEXT_INPUTS = new Set(['text', 'search', 'email', 'url', 'tel', 'password', 'number']);
const SPACE_ACTIVATES = new Set(['BUTTON', 'A', 'SUMMARY']);
const SPACE_ACTIVATING_INPUTS = new Set(['checkbox', 'radio', 'button', 'submit', 'reset']);

function spaceMeansSomething(target) {
  if (target.dataset?.pad) return false;
  if (SPACE_ACTIVATES.has(target.tagName)) return true;
  return target.tagName === 'INPUT' && SPACE_ACTIVATING_INPUTS.has(target.type);
}

export function keyAction(event) {
  if (event.ctrlKey || event.metaKey || event.altKey) return null;
  const action = SHORTCUTS[event.key.length === 1 ? event.key.toLowerCase() : ''];
  if (!action) return null;
  const target = event.target ?? {};
  if (target.isContentEditable || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT') return null;
  if (target.tagName === 'INPUT' && TEXT_INPUTS.has(target.type)) return null;
  if (event.key === ' ' && spaceMeansSomething(target)) return null;
  return action;
}
