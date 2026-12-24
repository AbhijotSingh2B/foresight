import { $, setText } from '../../core/dom.js';
import { airplayText } from '../../core/status.js';
import { serverSwitch } from '../../ui/switch.js';
import { createDemo } from './demo.js';
import { createSpeakers } from './speakers.js';
import view from './view.js';

export default {
  id: 'music',
  name: 'Music sources',
  icon: 'music',
  about: 'AirPlay, speakers, song memory',
  view,
  mount({ send, isPhone, settings }) {
    const { sync, resets } = settings;
    const speakers = createSpeakers({ send, isPhone });
    createDemo();
    const airplay = serverSwitch($('airplay-switch'), { sync, send: (on) => send({ type: 'airplay', on }) });
    const teach = serverSwitch($('teach-switch'), { sync, send: (on) => send({ type: 'teachSongs', on }) });
    resets.add({ id: 'teachSongs', name: 'pads teach song memory', host: $('rh-teachSongs'), differs: () => !$('teach-box').hidden && teach.on !== settings.defaults.teachSongs, reset: () => teach.set(settings.defaults.teachSongs) });

    // Shown only on the PC, and only when this server has the receiver.
    function applyAirplay(info) {
      $('airplay-box').hidden = isPhone() || !info || typeof info !== 'object';
      if ($('airplay-box').hidden) return;
      airplay.follow(info.on);
      const problem = info.status !== 'missing' && info.problem ? String(info.problem) : '';
      setText($('airplay-problem'), problem);
      $('airplay-problem').hidden = !problem;
      setText($('airplay-state'), airplayText(info));
    }
    function applyTeach(on) {
      if (typeof on !== 'boolean') return;
      $('teach-box').hidden = false;
      teach.follow(on);
    }

    return {
      hello(message) {
        $('sec-demo').hidden = Boolean(message.isPhone);
        speakers.apply(message.speakers);
        applyAirplay(message.airplay);
        applyTeach(message.teachSongs);
      },
      state(state) {
        speakers.apply(state.speakers);
        applyAirplay(state.airplay);
      },
      message: (message) => message.type === 'settings' && applyTeach(message.settings?.teachSongs),
    };
  },
};
