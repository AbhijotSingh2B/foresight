import { $ } from '../../core/dom.js';
import { DIFFUSERS, LOOKS, SOURCES } from '../../strip/index.js';
import { BatchSender } from '../../core/sync.js';
import { segmented } from '../../ui/segmented.js';
import { createStripSize } from './strip-size.js';

export default {
  id: 'strip',
  name: 'Strip',
  icon: 'strip',
  places: [], // opened by pressing the strip itself
  view: `
    <label class="switch"><span class="switch-text">Stream the show to the strip</span><input type="checkbox" role="switch" id="output-switch-use"><span class="switch-track" aria-hidden="true"></span></label>
    <div id="delay-quick" hidden><h3>Sound</h3><div class="seg-group groove" id="delay-pill"></div></div>
    <h3>Look</h3><div class="seg-group groove" id="look-switch"></div>
    <div id="diffuser-row" hidden><h3>Diffuser</h3><div class="seg-group groove" id="diffuser-switch"></div></div>
    <h3>Show</h3><div class="seg-group" id="view-switch"></div>
    <h3 id="strip-label">Preview size</h3>
    <div class="strip-size" role="group" aria-labelledby="strip-label">
      <label>LEDs per metre <select id="strip-per-metre"></select></label>
      <label>Length <select id="strip-metres"></select></label>
      <output class="dim" id="strip-total" aria-live="polite"></output>
    </div>
    <p class="hint" id="strip-hint"></p>`,

  mount(ctx) {
    const { strip, settings } = ctx;
    const { sync } = settings;
    const size = createStripSize({ send: ctx.send });

    const paintDiffuser = () => { $('diffuser-row').hidden = !['diffused', 'compare'].includes(strip.look); };
    const look = segmented($('look-switch'), { name: 'look', label: 'Look', options: LOOKS, onChange: (value) => { strip.setLook(value); paintDiffuser(); } });
    look.set(strip.look);
    paintDiffuser();
    segmented($('diffuser-switch'), { name: 'diffuser', label: 'Diffuser', options: DIFFUSERS, onChange: strip.setDiffuser }).set(strip.diffuser);
    segmented($('view-switch'), { name: 'view', label: 'Which picture', options: SOURCES, onChange: strip.setSource }).set(strip.source);

    // Live or Delayed. Its full settings are in Setup, Common; both follow the server.
    let seconds = 1.5;
    const delaySender = new BatchSender(({ on }) => ctx.send({ type: 'delay', on, seconds }));
    const timing = segmented($('delay-pill'), {
      name: 'delayPill',
      label: 'Sound timing',
      options: [{ value: 'live', label: 'Live' }, { value: 'delayed', label: 'Delayed' }],
      onChange: (value) => {
        sync.edit('delayPill', value);
        delaySender.push({ on: value === 'delayed' });
      },
    });

    const output = $('output-switch-use');
    output.addEventListener('change', () => {
      sync.edit('outputUse', output.checked);
      ctx.send({ type: 'output', on: output.checked });
    });

    return {
      hello: (message) => size.apply(message.previewStrip),
      state(state) {
        size.apply(state.previewStrip);
        if (state.wled) {
          const { outputUse } = sync.merge({ outputUse: Boolean(state.wled.output) });
          if (outputUse !== undefined) output.checked = outputUse;
        }
        $('delay-quick').hidden = ctx.isPhone() || !state.delay;
        if (!state.delay) return;
        seconds = Number(state.delay.seconds) || seconds;
        const { delayPill } = sync.merge({ delayPill: state.delay.on ? 'delayed' : 'live' });
        if (delayPill !== undefined) timing.set(delayPill);
      },
    };
  },
};
