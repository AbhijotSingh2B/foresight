import { onAccent } from './color.js';
import { coverColours, readableAccent } from './cover-colours.js';
import { load, save } from './store.js';

export const APPEARANCES = [{ value: 'auto', label: 'Follow device' }, { value: 'light', label: 'Light' }, { value: 'dark', label: 'Dark' }];
/** Behind the page: the cover, softened, with the strip's light; or plain pink. */
export const BACKGROUNDS = [{ value: 'cover', label: 'Cover and strip' }, { value: 'pink', label: 'Pink' }];
/** 'cover' matches the artwork; the others are fixed hues ({ h, s }). */
export const ACCENTS = [
  { value: 'cover', label: 'Match the cover' },
  { value: 'pink', label: 'Pink', h: 340, s: 0.72 },
  { value: 'blue', label: 'Blue', h: 212, s: 0.8 },
  { value: 'green', label: 'Green', h: 150, s: 0.7 },
  { value: 'graphite', label: 'Graphite', h: 340, s: 0.04 },
];
// The default colours, as in tokens.css, used here only to check that a chosen accent reads on them.
export const DEFAULTS = { light: { base: '#fdeaf0', card: '#ffffff', accent: '#d92662' }, dark: { base: '#060405', card: '#1c1b1d', accent: '#ff7ba6', tint: '#f0457f' } };

const pick = (list, value) => (list.some((item) => item.value === value) ? value : list[0].value);

/** Sets the page's colours from the cover, the appearance and the chosen accent. The only writer of colour tokens. */
export function createTheme({ media = matchMedia('(prefers-color-scheme: dark)'), root = document.documentElement, meta = null, onChange = () => {} } = {}) {
  let appearance = pick(APPEARANCES, load('appearance'));
  let accent = pick(ACCENTS, load('accentChoice', 'pink'));
  let background = pick(BACKGROUNDS, load('background'));
  let pixels = null; // the cover, or null for the default colours

  const isDark = () => (appearance === 'auto' ? media.matches : appearance === 'dark');

  function apply() {
    const dark = isDark();
    const colours = pixels && background === 'cover' ? coverColours(pixels, dark) : { ...DEFAULTS[dark ? 'dark' : 'light'] };
    const fixed = ACCENTS.find((item) => item.value === accent);
    if (fixed.h !== undefined) colours.accent = readableAccent(fixed.h, fixed.s, { ...colours, dark });
    root.dataset.theme = dark ? 'dark' : 'light';
    root.dataset.background = background;
    root.style.setProperty('--base', colours.base);
    if (dark) root.style.setProperty('--tint', colours.tint);
    root.style.setProperty('--accent', colours.accent);
    root.style.setProperty('--on-accent', onAccent(colours.accent));
    meta?.setAttribute('content', colours.base);
    onChange();
  }

  media.addEventListener?.('change', apply);
  apply();
  return {
    setCover(next) {
      pixels = next;
      apply();
    },
    get appearance() {
      return appearance;
    },
    get accent() {
      return accent;
    },
    get background() {
      return background;
    },
    setBackground(value) {
      save('background', (background = pick(BACKGROUNDS, value)));
      apply();
    },
    setAppearance(value) {
      save('appearance', (appearance = pick(APPEARANCES, value)));
      apply();
    },
    setAccent(value) {
      save('accentChoice', (accent = pick(ACCENTS, value)));
      apply();
    },
  };
}
