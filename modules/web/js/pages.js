import { $ } from './dom.js';

export const PAGES = ['use', 'setup'];
const KEY = 'lightshow.page';

export function pageFromHash(hash) {
  const id = String(hash ?? '').replace(/^#/, '');
  return PAGES.includes(id) ? id : null;
}

function defaultStorage() {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

// Two pages in one app: Use (while listening) and Setup. The choice is kept in localStorage and in the address (#use, #setup).
export function createPages({
  storage = defaultStorage(),
  getHash = () => globalThis.location?.hash,
  setHash = (id) => globalThis.history?.replaceState?.(null, '', `#${id}`),
  onChange = () => {},
} = {}) {
  const tabs = Object.fromEntries(PAGES.map((id) => [id, $(`tab-${id}`)]));
  const panels = Object.fromEntries(PAGES.map((id) => [id, $(`panel-${id}`)]));
  let page = 'use';

  function saved() {
    try {
      const value = storage?.getItem(KEY);
      return PAGES.includes(value) ? value : null;
    } catch {
      return null;
    }
  }

  function paint() {
    for (const id of PAGES) {
      const selected = id === page;
      tabs[id].setAttribute('aria-selected', String(selected));
      tabs[id].setAttribute('tabindex', selected ? '0' : '-1');
      panels[id].hidden = !selected;
    }
    document.body.dataset.page = page;
  }

  function select(id, { focus = false, remember = true } = {}) {
    if (!PAGES.includes(id)) return;
    page = id;
    paint();
    if (remember) {
      try {
        storage?.setItem(KEY, id);
      } catch {
        // A blocked store: the choice lasts until the page closes.
      }
      setHash(id);
    }
    if (focus) tabs[id].focus?.();
    onChange(id);
  }

  for (const id of PAGES) {
    tabs[id].addEventListener('click', () => select(id));
    tabs[id].addEventListener('keydown', (event) => {
      const at = PAGES.indexOf(id);
      const next = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: PAGES.length - 1 }[event.key];
      if (next === undefined) return;
      event.preventDefault();
      select(PAGES[(next + PAGES.length) % PAGES.length], { focus: true });
    });
  }
  globalThis.window?.addEventListener?.('hashchange', () => {
    const id = pageFromHash(getHash());
    if (id && id !== page) select(id, { remember: true });
  });

  select(pageFromHash(getHash()) ?? saved() ?? 'use', { remember: false });
  return {
    get page() {
      return page;
    },
    select,
  };
}
