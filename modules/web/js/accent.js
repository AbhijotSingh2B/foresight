import { make } from './dom.js';
import { segmented } from './segmented.js';
import { hexToRgb, isHex, onAccent } from './color.js';

export const ACCENTS = [
  { value: '#9ccbff', label: 'Ice' },
  { value: '#d4ff5c', label: 'Lime' },
  { value: '#6ef0c4', label: 'Mint' },
  { value: '#ff8a7a', label: 'Coral' },
];
const KEY = 'lightshow.accent';

function load() {
  try {
    const saved = localStorage.getItem(KEY);
    return isHex(saved) ? saved.toLowerCase() : ACCENTS[0].value;
  } catch {
    return ACCENTS[0].value;
  }
}

function save(hex) {
  try {
    localStorage.setItem(KEY, hex);
  } catch {
    // Private mode or a blocked store: the choice lasts until the page closes.
  }
}

// The only place that writes the accent keys; the stylesheet holds the defaults.
export function applyAccent(hex) {
  const style = document.documentElement.style;
  style.setProperty('--accent', hex);
  style.setProperty('--on-accent', onAccent(hex));
  style.setProperty('--accent-soft', `rgba(${hexToRgb(hex).join(',')},0.14)`);
}

export function createAccentPicker(container, { onChange = () => {} } = {}) {
  let chosen = load();
  const picker = segmented(container, {
    name: 'accent',
    label: 'Accent colour',
    options: ACCENTS,
    onChange: (value) => {
      chosen = value;
      applyAccent(value);
      save(value);
      onChange();
    },
    render: (face, option) => {
      const dot = make('span', 'accent-dot');
      dot.style.backgroundColor = option.value;
      face.append(dot, make('span', undefined, option.label));
    },
  });
  applyAccent(chosen);
  picker.set(chosen);
  return {
    ...picker,
    get current() {
      return chosen;
    },
    choose(hex) {
      chosen = hex;
      applyAccent(hex);
      save(hex);
      picker.set(hex);
      onChange();
    },
  };
}
