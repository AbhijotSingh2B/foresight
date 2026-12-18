import { $ } from './dom.js';

const TABS = ['show', 'strobe', 'setup'];
const WIDE = '(min-width: 64rem)';

// Below 64rem the three panels are tabs; above it Show and Strobe are always on screen and Setup is a drawer.
export function createLayout() {
  const query = matchMedia(WIDE);
  const tabs = Object.fromEntries(TABS.map((id) => [id, $(`tab-${id}`)]));
  const panels = Object.fromEntries(TABS.map((id) => [id, $(`panel-${id}`)]));
  const toggle = $('setup-toggle');
  let tab = 'show';
  let drawer = false;
  let wide = Boolean(query.matches);

  function paint() {
    for (const id of TABS) {
      const selected = id === tab;
      tabs[id].setAttribute('aria-selected', String(selected));
      tabs[id].setAttribute('tabindex', selected ? '0' : '-1');
      if (wide) {
        panels[id].removeAttribute('role');
        panels[id].removeAttribute('aria-labelledby');
        panels[id].hidden = id === 'setup' && !drawer;
      } else {
        panels[id].setAttribute('role', 'tabpanel');
        panels[id].setAttribute('aria-labelledby', `tab-${id}`);
        panels[id].hidden = !selected;
      }
    }
    if (wide) panels.setup.setAttribute('aria-labelledby', 'h-setup');
    toggle.setAttribute('aria-expanded', String(drawer));
  }

  function select(id, { focus = false } = {}) {
    tab = id;
    paint();
    if (focus) tabs[id].focus?.();
  }

  function openDrawer(open, { focus = true } = {}) {
    drawer = open;
    paint();
    if (!focus) return;
    if (open) $('h-setup').focus?.();
    else toggle.focus?.();
  }

  for (const id of TABS) {
    tabs[id].addEventListener('click', () => select(id));
    tabs[id].addEventListener('keydown', (event) => {
      const at = TABS.indexOf(id);
      const next = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: TABS.length - 1 }[event.key];
      if (next === undefined) return;
      event.preventDefault();
      select(TABS[(next + TABS.length) % TABS.length], { focus: true });
    });
  }
  toggle.addEventListener('click', () => openDrawer(!drawer));
  $('setup-close').addEventListener('click', () => openDrawer(false));
  panels.setup.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && wide && drawer) openDrawer(false);
  });
  query.addEventListener?.('change', (event) => {
    wide = event.matches;
    paint();
  });
  paint();

  return {
    get wide() {
      return wide;
    },
    select,
    openDrawer,
  };
}
