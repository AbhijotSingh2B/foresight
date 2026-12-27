import { createSetup } from './checklist.js';
import view from './view.js';

export default {
  id: 'guide',
  name: 'Start here',
  icon: 'guide',
  about: 'What works and what to fix',
  view,
  mount(ctx) {
    let state = null;
    const checklist = createSetup({
      send: ctx.send,
      isPhone: ctx.isPhone,
      context: () => ({ count: state?.wled?.count, seconds: state?.delay?.seconds }),
      openGroup: () => ctx.stage.openSetup('guide'),
      onNotice: () => ctx.onSetupNotice?.(),
    });
    return {
      hello: (message) => checklist.apply(message.setup),
      state: (next) => { state = next; },
      message: (message) => message.type === 'setup' && checklist.apply(message.setup),
    };
  },
};
