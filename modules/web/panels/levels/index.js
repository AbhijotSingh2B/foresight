import { $, setText } from '../../core/dom.js';
import { icon } from '../../core/icons.js';
import { dragVertically } from '../../ui/slider.js';
import { createVolume } from './volume.js';

const LEVELS = [{ key: 'brightness', name: 'Brightness', icon: 'levels' }, { key: 'energy', name: 'Energy', icon: 'energy' }];
const VOLUME = { key: 'volume', name: 'Volume', icon: 'sound', hidden: true };

/** Wires one tall slider (0 to 1) and returns its painter. */
function tall(key, onInput) {
  const input = $(`s-${key}`);
  const paint = (value) => {
    input.value = value;
    $(`fill-${key}`).style.transform = `scaleY(${value})`;
    setText($(`o-${key}`), `${Math.round(value * 100)}%`);
  };
  input.addEventListener('input', () => {
    const value = Number(input.value);
    paint(value);
    onInput(value);
  });
  dragVertically($(`track-${key}`), input);
  return paint;
}

export default {
  id: 'levels',
  name: 'Levels',
  icon: 'levels',
  places: ['pc', 'phone'],
  view: `
    <div class="levels">${[...LEVELS, VOLUME].map((level) => `
      <div class="level" id="level-${level.key}"${level.hidden ? ' hidden' : ''}>
        <div class="level-track" id="track-${level.key}"><i class="level-fill" id="fill-${level.key}"></i>${icon(level.icon)}<input id="s-${level.key}" type="range" min="0" max="1" step="0.01" value="0" aria-orientation="vertical"></div>
        <label for="s-${level.key}">${level.name}</label> <output class="dim" id="o-${level.key}" for="s-${level.key}">--</output>
      </div>`).join('')}
    </div>
    <p class="hint levels-hint">Higher energy makes the lights react harder.</p>`,

  mount({ settings, send }) {
    for (const { key, name } of LEVELS) {
      settings.bind(key, tall(key, (value) => settings.edit(key, value)));
      settings.resettable(key, name.toLowerCase());
    }
    settings.resets.addSection({ name: 'Levels', host: $('pop-reset-levels'), ids: LEVELS.map(({ key }) => key), ask: false });
    const volume = createVolume({ send, tall });
    return { state: (state) => volume.apply(state.volume) };
  },
};
