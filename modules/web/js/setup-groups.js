import { $ } from './dom.js';

export const GROUPS = ['lights', 'sound', 'music', 'device', 'advanced'];
const KEY = 'lightshow.setupGroup';

function defaultStorage() {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

// Setup shows one task group at a time (Lights, Sound, Music sources, Device, Advanced). The last one stays chosen.
export function createSetupGroups({ storage = defaultStorage() } = {}) {
  const tabs = Object.fromEntries(GROUPS.map((id) => [id, $(`sgtab-${id}`)]));
  const panels = Object.fromEntries(GROUPS.map((id) => [id, $(`sg-${id}`)]));
  let group = GROUPS[0];

  function saved() {
    try {
      const value = storage?.getItem(KEY);
      return GROUPS.includes(value) ? value : null;
    } catch {
      return null;
    }
  }

  function paint() {
    for (const id of GROUPS) {
      const selected = id === group;
      tabs[id].setAttribute('aria-selected', String(selected));
      tabs[id].setAttribute('tabindex', selected ? '0' : '-1');
      panels[id].hidden = !selected;
      if (selected) tabs[id].scrollIntoView?.({ inline: 'center', block: 'nearest' });
    }
  }

  function select(id, { focus = false } = {}) {
    if (!GROUPS.includes(id)) return;
    group = id;
    paint();
    try {
      storage?.setItem(KEY, id);
    } catch {
      // A blocked store: the choice lasts until the page closes.
    }
    if (focus) tabs[id].focus?.();
  }

  for (const id of GROUPS) {
    tabs[id].addEventListener('click', () => select(id));
    tabs[id].addEventListener('keydown', (event) => {
      const at = GROUPS.indexOf(id);
      const next = { ArrowRight: at + 1, ArrowDown: at + 1, ArrowLeft: at - 1, ArrowUp: at - 1, Home: 0, End: GROUPS.length - 1 }[event.key];
      if (next === undefined) return;
      event.preventDefault();
      select(GROUPS[(next + GROUPS.length) % GROUPS.length], { focus: true });
    });
  }
  select(saved() ?? group);
  return {
    get group() {
      return group;
    },
    select,
  };
}
