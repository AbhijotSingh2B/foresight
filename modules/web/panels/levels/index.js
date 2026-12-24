import { $, setText } from '../../core/dom.js';
import { icon } from '../../core/icons.js';
import { dragVertically } from '../../ui/slider.js';

const LEVELS = [{ key: 'brightness', name: 'Brightness', icon: 'levels' }, { key: 'energy', name: 'Energy', icon: 'energy' }];

export default {
  id: 'levels',
  name: 'Levels',
  icon: 'levels',
  places: ['pc', 'phone'],
  view: `
    <div class="levels">${LEVELS.map((level) => `
      <div class="level">
        <div class="level-track" id="track-${level.key}"><i class="level-fill" id="fill-${level.key}"></i>${icon(level.icon)}<input id="s-${level.key}" type="range" min="0" max="1" step="0.01" value="0" aria-orientation="vertical"></div>
        <label for="s-${level.key}">${level.name}</label> <output class="dim" id="o-${level.key}" for="s-${level.key}">--</output>
      </div>`).join('')}
    </div>
    <p class="hint levels-hint">Higher energy makes the lights react harder.</p>`,

  mount({ settings }) {
    for (const { key, name } of LEVELS) {
      const input = $(`s-${key}`);
      const paint = (value) => {
        input.value = value;
        $(`fill-${key}`).style.transform = `scaleY(${value})`;
        setText($(`o-${key}`), `${Math.round(value * 100)}%`);
      };
      input.addEventListener('input', () => {
        const value = Number(input.value);
        paint(value);
        settings.edit(key, value);
      });
      dragVertically($(`track-${key}`), input);
      settings.bind(key, paint);
      settings.resettable(key, name.toLowerCase());
    }
    settings.resets.addSection({ name: 'Levels', host: $('pop-reset-levels'), ids: LEVELS.map(({ key }) => key), ask: false });
  },
};
