import { $, make } from '../../core/dom.js';
import { isHex } from '../../core/color.js';
import { segmented } from '../../ui/segmented.js';

/** A theme's colours as equal, solid slices of a circle. */
export function slices(colors) {
  const list = (Array.isArray(colors) ? colors : []).filter(isHex);
  const each = 360 / list.length;
  return list.length ? `conic-gradient(${list.map((colour, i) => `${colour} ${i * each}deg ${(i + 1) * each}deg`).join(', ')})` : '';
}

export default {
  id: 'colours',
  name: 'Colours',
  icon: 'colours',
  places: ['pc', 'phone'],
  view: '<div class="themes" id="themes"></div>',

  mount({ settings }) {
    const themes = segmented($('themes'), {
      name: 'theme',
      label: 'Light colours',
      options: [],
      onChange: (value) => settings.edit('theme', value),
      render(face, option) {
        const circle = make('span', 'theme-circle');
        circle.style.background = slices(option.colors);
        face.append(circle, make('span', '', option.label));
      },
    });
    settings.bind('theme', themes.set);
    settings.resettable('theme', 'colours');
    settings.resets.addSection({ name: 'Colours', host: $('pop-reset-colours'), ids: ['theme'], ask: false });

    return {
      hello(message) {
        const list = (message.themes ?? []).filter((theme) => theme?.id);
        list.sort((a, b) => Number(b.id === 'auto') - Number(a.id === 'auto')); // Auto first, the rest as they come
        themes.setOptions(list.map(({ id, name, colors }) => ({ value: id, label: name ?? id, colors })));
      },
    };
  },
};
