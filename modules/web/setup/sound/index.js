import { $, setText } from '../../core/dom.js';
import { soundText } from '../../core/status.js';
import { createTiming } from './timing.js';
import view from './view.js';

export default {
  id: 'sound',
  name: 'Sound',
  icon: 'sound',
  about: 'What it hears, light timing',
  view,
  mount(ctx) {
    const timing = createTiming({ send: ctx.send, resets: ctx.settings.resets, isPhone: ctx.isPhone });
    return {
      hello: timing.applyHello,
      state(state) {
        setText($('sound-status'), soundText(state.audio));
        timing.applyState(state);
      },
      message: (message) => message.type === 'pong' && timing.applyPong(message),
    };
  },
};
