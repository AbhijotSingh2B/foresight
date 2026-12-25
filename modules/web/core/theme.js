import { onAccent } from './color.js';
import { coverAccent, PAGE, readableAccent } from './cover-colours.js';
import { load, save } from './store.js';

export const APPEARANCES = [{ value: 'auto', label: 'Follow device' }, { value: 'light', label: 'Light' }, { value: 'dark', label: 'Dark' }];
/** Behind the page: the cover, softened, with the strip's light; or plain black or white. */
export const BACKGROUNDS = [{ value: 'cover', label: 'Cover and strip' }, { value: 'plain', label: 'Black and white' }];
/** 'cover' matches the artwork; pink is the default; the others are fixed hues ({ h, s }). */
export const ACCENTS = [
  { value: 'pink', label: 'Pink' },
  { value: 'cover', label: 'Match the cover' },
  { value: 'blue', label: 'Blue', h: 212, s: 0.8 },
  { value: 'green', label: 'Green', h: 150, s: 0.7 },
  { value: 'graphite', label: 'Graphite', h: 340, s: 0.04 },
];
/** The default accent, as in tokens.css. */
export const DEFAULT_ACCENT = { light: '#c21f57', dark: '#ff7ba6' };

const pick = (list, value) => (list.some((item) => item.value === value) ? value : list[0].value);

/** Sets the page's colours from the appearance and the chosen accent. The only writer of colour tokens. */
export function createTheme({ media = matchMedia('(prefers-color-scheme: dark)'), root = document.documentElement, meta = null, onChange = () => {} } = {}) {
  let appearance = pick(APPEARANCES, load('appearance'));
  let accent = pick(ACCENTS, load('accentChoice'));
  let background = pick(BACKGROUNDS, load('background') === 'pink' ? 'plain' : load('background'));
  let pixels = null; // the cover, or null

  const isDark = () => (appearance === 'auto' ? media.matches : appearance === 'dark');

  function apply() {
    const dark = isDark();
    const mode = dark ? 'dark' : 'light';
    const { h, s } = ACCENTS.find((item) => item.value === accent);
    const matched = accent === 'cover' && pixels && coverAccent(pixels, dark);
    const colour = h !== undefined ? readableAccent(h, s, dark) : matched || DEFAULT_ACCENT[mode];
    root.dataset.theme = mode;
    root.dataset.background = background;
    root.style.setProperty('--accent', colour);
    root.style.setProperty('--on-accent', onAccent(colour));
    meta?.setAttribute('content', PAGE[mode].base);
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
