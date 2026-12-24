import { $, setText } from '../../core/dom.js';
import { currentText, ddpLost, espText } from '../../core/status.js';
import { segmented } from '../../ui/segmented.js';
import { serverSwitch } from '../../ui/switch.js';
import view from './view.js';

const LED_TYPES = [{ value: 'follow', label: 'Follow ESP32' }, { value: 'ws2812b', label: 'WS2812B' }, { value: 'sk6812', label: 'SK6812' }, { value: 'sk6812rgbw', label: 'SK6812 RGBW' }];
const LOST_AFTER_MS = 4000; // a gap while starting up isn't worth a button

export default {
  id: 'device',
  name: 'Device',
  icon: 'device',
  about: 'ESP32, current, LED type',
  view,
  mount({ send, settings: { sync } }) {
    let lostSince = 0;
    const output = serverSwitch($('output-switch'), { sync, send: (on) => send({ type: 'output', on }) });
    $('ddp-reconnect').addEventListener('click', () => send({ type: 'reconnectDdp' }));
    const ledType = segmented($('led-type'), {
      name: 'ledType',
      label: 'LED type in the preview',
      options: LED_TYPES,
      onChange(value) {
        sync.edit('ledType', value);
        send({ type: 'sim', typeId: value === 'follow' ? null : value });
      },
    });

    return {
      state(state) {
        setText($('esp-status'), espText(state.wled));
        if (!ddpLost(state.wled)) lostSince = 0;
        else lostSince ||= Date.now();
        $('ddp-reconnect').hidden = !lostSince || (!state.wled.override && Date.now() - lostSince < LOST_AFTER_MS);
        const current = currentText(state.sim);
        setText($('current-value'), current.value);
        setText($('current-note'), current.note);
        $('current-note').hidden = !current.note;
        if (state.wled) output.follow(state.wled.output);
        if (!state.sim) return;
        const accepted = sync.merge({ ledType: state.sim.following ? 'follow' : state.sim.typeId });
        if (accepted.ledType !== undefined) ledType.set(accepted.ledType);
      },
    };
  },
};
