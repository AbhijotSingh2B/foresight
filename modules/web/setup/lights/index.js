import { $, make } from '../../core/dom.js';
import { effectOptions, lookActive } from '../../core/format.js';
import { segmented } from '../../ui/segmented.js';
import { createSegments } from './segments.js';
import { createStrobe } from './strobe.js';
import { createSystemCards } from './system-cards.js';
import view from './view.js';

export default {
  id: 'lights',
  name: 'Light details',
  icon: 'style',
  about: 'Looks, strobe, segments',
  view,
  mount(ctx) {
    const { settings, send } = ctx;
    const cards = createSystemCards({ send, confirm: settings.resets.confirm });
    const segments = createSegments({ send });
    const strobe = createStrobe(ctx);

    const effect = segmented($('effects'), { name: 'effect', label: 'Effect', options: [], onChange: (value) => settings.edit('effect', value) });
    settings.bind('effect', effect.set);
    settings.resettable('effect', 'effect', $('rh-effect'));

    let looks = [];
    const lookBox = $('looks');
    settings.onChange((values) => [...lookBox.children].forEach((button, i) => button.setAttribute('aria-pressed', String(lookActive(looks[i], values)))));

    function lookButton(look) {
      const button = make('button', 'b', look.name ?? look.id);
      button.type = 'button';
      button.addEventListener('click', () => {
        for (const [key, value] of Object.entries(look.settings ?? {})) settings.set(key, value);
      });
      return button;
    }
    const showSegments = (info) => { if (!ctx.isPhone()) segments.apply(info); };

    return {
      hello(message) {
        looks = (message.presets ?? []).filter((look) => look?.id);
        lookBox.replaceChildren(...looks.map(lookButton));
        effect.setOptions(effectOptions(message.effects));
        strobe.hello(message);
        cards.setSystems({ systems: message.systems, auto: message.auto });
        cards.setValues(message.settings?.systemSliders);
        cards.setValues(message.systemSliders);
        showSegments(message.segments);
      },
      state(state) {
        strobe.state(state);
        showSegments(state.segments);
      },
      message(message) {
        if (message.type === 'sliders') cards.setValues(message.systemSliders);
        if (message.type === 'settings') cards.setValues(message.settings?.systemSliders);
      },
    };
  },
};
