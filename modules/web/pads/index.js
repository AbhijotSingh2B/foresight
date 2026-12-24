// The four pads: hold Strobe or Blackout, tap Burst or Drop. Also the keys Space, B, C, D and T.
import { $, setText } from '../core/dom.js';
import { loadView } from '../core/markup.js';
import { createPads } from './pads.js';
import view from './view.js';

const HELD = { strobe: 'Strobe', blackout: 'Blackout' };

export function mount(ctx) {
  loadView(view, $('pads'));
  let style = 'the show';

  // A held pad overrides the show; say so on screen and to screen readers.
  function onHold(held) {
    const names = held.map((pad) => HELD[pad]).filter(Boolean);
    const text = names.length ? `${names.join(' and ')} held, overriding ${style}` : '';
    setText($('override'), text);
    $('override').hidden = !text;
    setText($('override-live'), text);
  }
  const pads = createPads({ send: ctx.send, isOnline: ctx.isLive, onHold });

  return {
    online(next) {
      if (next === 'live') return;
      pads.releaseAll();
      pads.hideNotDrop();
    },
    visible: pads.releaseAll,
    state(state) {
      style = state.system?.active ? state.system.active[0].toUpperCase() + state.system.active.slice(1) : 'the show';
    },
    message(message) {
      if (message.type === 'event' && message.event?.type === 'drop') pads.dropHappened();
    },
  };
}
