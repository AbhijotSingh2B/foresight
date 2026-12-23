import { $ } from './dom.js';

export const GROUPS = ['guide', 'common', 'lights', 'sound', 'music', 'device', 'advanced'];
const KEY = 'lightshow.setupGroup';
/** From this width (900 px) every group shows on one page and the list on the side only jumps to a group. */
export const WIDE_QUERY = '(min-width: 56.25rem)';

function defaultStorage() {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

/** The ARIA each element of the group list and the groups takes in the two modes. */
export function groupAria(wide, id, selected) {
  return wide
    ? { nav: { role: null, label: 'Jump to a group' }, tab: { role: null, selected: null, tabindex: null }, panel: { role: 'region', labelledby: `sgh-${id}`, hidden: false } }
    : { nav: { role: 'tablist', label: 'Setup group' }, tab: { role: 'tab', selected: String(selected), tabindex: selected ? '0' : '-1' }, panel: { role: 'tabpanel', labelledby: `sgtab-${id}`, hidden: !selected } };
}

// Wide: all five groups on one page, the list jumps to one. Narrow: one task group at a time (Lights, Sound,
// Music sources, Device, Advanced), and the last one stays chosen.
export function createSetupGroups({ storage = defaultStorage(), media = typeof matchMedia === 'function' ? matchMedia(WIDE_QUERY) : null } = {}) {
  const nav = $('sg-nav');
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

  const isWide = () => Boolean(media?.matches);
  const setOrRemove = (element, name, value) => (value === null ? element.removeAttribute(name) : element.setAttribute(name, value));

  function paint() {
    const wide = isWide();
    const first = groupAria(wide, GROUPS[0], true);
    setOrRemove(nav, 'role', first.nav.role);
    nav.setAttribute('aria-label', first.nav.label);
    for (const id of GROUPS) {
      const selected = id === group;
      const aria = groupAria(wide, id, selected);
      setOrRemove(tabs[id], 'role', aria.tab.role);
      setOrRemove(tabs[id], 'aria-selected', aria.tab.selected);
      setOrRemove(tabs[id], 'tabindex', aria.tab.tabindex);
      setOrRemove(tabs[id], 'aria-controls', wide ? null : `sg-${id}`);
      panels[id].setAttribute('role', aria.panel.role);
      panels[id].setAttribute('aria-labelledby', aria.panel.labelledby);
      panels[id].hidden = aria.panel.hidden;
      if (selected && !wide) tabs[id].scrollIntoView?.({ inline: 'center', block: 'nearest' });
    }
  }

  function select(id, { focus = false, jump = false } = {}) {
    if (!GROUPS.includes(id)) return;
    group = id;
    paint();
    if (isWide() && jump) {
      const heading = $(`sgh-${id}`);
      panels[id].scrollIntoView?.({ block: 'start' });
      if (focus) heading.focus?.();
    }
    try {
      storage?.setItem(KEY, id);
    } catch {
      // A blocked store: the choice lasts until the page closes.
    }
    if (focus && !isWide()) tabs[id].focus?.();
  }

  for (const id of GROUPS) {
    tabs[id].addEventListener('click', () => select(id, { jump: true }));
    tabs[id].addEventListener('keydown', (event) => {
      if (isWide()) return;
      const at = GROUPS.indexOf(id);
      const next = { ArrowRight: at + 1, ArrowDown: at + 1, ArrowLeft: at - 1, ArrowUp: at - 1, Home: 0, End: GROUPS.length - 1 }[event.key];
      if (next === undefined) return;
      event.preventDefault();
      select(GROUPS[(next + GROUPS.length) % GROUPS.length], { focus: true });
    });
  }
  media?.addEventListener?.('change', paint);
  select(saved() ?? group);
  return {
    get group() {
      return group;
    },
    select,
  };
}
