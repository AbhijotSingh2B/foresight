// Copy this folder, rename it, then add it to PANELS in ../index.js. That is all: the button, sheet, motion and closing
// come for free. Colours, sizes and durations come from css/tokens.css.
import { $, setText } from '../../core/dom.js';

export default {
  id: 'example', // the folder's name
  name: 'Example', // on the button and at the top of the pop-up
  icon: 'style', // from core/icons.js
  places: ['pc', 'phone'], // where it has a button
  view: '<p id="example-text"></p>', // your own fixed HTML; server text only through setText

  mount(ctx) {
    // ctx.settings.edit('brightness', 0.5) changes a setting; ctx.send({ type: ... }) sends any other message.
    return {
      state: (state) => setText($('example-text'), `${Math.round(state.bpm)} beats a minute`), // 10 times a second
    };
  },
};
