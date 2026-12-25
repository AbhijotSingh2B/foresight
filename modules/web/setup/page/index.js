// How the page itself looks and works on this device. Nothing here changes the lights.
import { $, make } from '../../core/dom.js';
import { MODES } from '../../core/performance.js';
import { ACCENTS, APPEARANCES, BACKGROUNDS } from '../../core/theme.js';
import { segmented } from '../../ui/segmented.js';
import { createOrder } from './order.js';
import view from './view.js';

export default {
  id: 'page',
  name: 'Appearance',
  icon: 'colours',
  about: 'Light or dark, accent, buttons',
  view,
  mount({ theme, performance, strip, buttons, settings: { resets } }) {
    segmented($('appearance'), { name: 'appearance', label: 'Appearance', options: APPEARANCES, onChange: (value) => theme.setAppearance(value) }).set(theme.appearance);

    segmented($('background'), { name: 'background', label: 'Background', options: BACKGROUNDS, onChange: (value) => theme.setBackground(value) }).set(theme.background);

    const accent = segmented($('accent-picker'), {
      name: 'accent',
      label: 'Accent colour',
      options: ACCENTS,
      onChange(value) {
        theme.setAccent(value);
        resets.refresh();
      },
      render(face, option) {
        const dot = make('span', 'accent-dot');
        dot.dataset.accent = option.value;
        face.append(dot, make('span', '', option.label));
      },
    });
    accent.set(theme.accent);
    resets.add({
      id: 'accent',
      name: 'accent colour',
      host: $('rh-accent'),
      differs: () => theme.accent !== ACCENTS[0].value,
      reset() {
        theme.setAccent(ACCENTS[0].value);
        accent.set(ACCENTS[0].value);
      },
    });

    const names = { auto: 'Auto', full: 'Full', light: 'Light' };
    segmented($('performance'), { name: 'performance', label: 'Performance', options: MODES.map((value) => ({ value, label: names[value] })), onChange: (value) => performance.choose(value) }).set(performance.mode);
    const live = $('paused-switch');
    live.checked = !strip.paused;
    live.addEventListener('change', () => strip.setPaused(!live.checked));

    createOrder({ list: $('button-order'), buttons });
    return { performance: (light) => { $('paused-row').hidden = !light; } };
  },
};
