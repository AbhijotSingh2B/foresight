import { $, setText } from '../../core/dom.js';
import { flashText, patternSteps } from '../../core/format.js';
import { segmented } from '../../ui/segmented.js';

export default {
  id: 'flashes',
  name: 'Flashes',
  icon: 'flashes',
  places: ['pc', 'phone'],
  view: `
    <div class="seg-group groove" id="strobe-mode"></div>
    <label class="switch"><span class="switch-text">Strobe on drops</span><input type="checkbox" role="switch" id="auto-strobe"><span class="switch-track" aria-hidden="true"></span></label>
    <p class="hint" id="flash-text"></p>
    <p class="warning" id="strobe-warning" hidden>Full strobe flashes up to 10 times a second. Warn guests first.</p>
    <div id="tempo-slot"></div>`,

  mount({ settings }) {
    const { values } = settings;
    let patterns = [];
    let bpm = 0;
    const mode = segmented($('strobe-mode'), {
      name: 'strobeMode',
      label: 'Flashes',
      options: [{ value: 'off', label: 'Off' }, { value: 'soft', label: 'Soft' }, { value: 'full', label: 'Full' }],
      onChange: (value) => settings.edit('strobeMode', value),
    });
    settings.bind('strobeMode', mode.set);
    const onDrops = $('auto-strobe');
    onDrops.addEventListener('change', () => settings.edit('autoStrobe', onDrops.checked));
    settings.bind('autoStrobe', (value) => { onDrops.checked = Boolean(value); });

    function paint() {
      $('strobe-warning').hidden = values.strobeMode !== 'full';
      setText($('flash-text'), flashText(values.strobeMode, patternSteps(values.strobePattern, patterns, values.strobeSteps), bpm));
    }
    settings.onChange(paint);
    settings.resettable('strobeMode', 'flashes');
    settings.resettable('autoStrobe', 'strobe on drops');
    settings.resets.addSection({ name: 'Flashes', host: $('pop-reset-flashes'), ids: ['strobeMode', 'autoStrobe'], ask: false });

    return {
      hello(message) {
        patterns = (message.strobePatterns ?? []).filter((pattern) => pattern?.id);
      },
      state(state) {
        bpm = Number(state.bpm) || 0;
        paint();
      },
    };
  },
};
