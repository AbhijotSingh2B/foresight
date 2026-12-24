import { $, make, onPress, setText } from '../../core/dom.js';
import { beatPulse, bpmText } from '../../core/status.js';

export default {
  id: 'tempo',
  name: 'Tempo',
  icon: 'tempo',
  places: ['pc'], // on a phone it sits inside Flashes
  label: (state) => (Number(state.bpm) ? `${bpmText(state).value} BPM` : 'Tempo'),
  view: `
    <div id="tempo-home"><div class="tempo" id="tempo">
      <p><span class="bpm" id="bpm">--</span> <span class="dim">BPM</span></p>
      <div class="tempo-side"><div class="bar-dots" id="bar-dots" aria-hidden="true"></div><p class="hint" id="bpm-note"></p></div>
      <button type="button" class="b" id="tap-tempo" title="Tap on the beat when the BPM is wrong. It holds for a minute.">Tap tempo <kbd>T</kbd></button>
    </div></div>`,

  mount(ctx) {
    const dots = Array.from({ length: 4 }, () => make('i'));
    $('bar-dots').append(...dots);
    onPress($('tap-tempo'), () => ctx.isLive() && ctx.send({ type: 'tap' }));
    let state = null;
    let heardStateAt = 0;
    let lit = -1;

    const settle = () => $(ctx.isWide() ? 'tempo-home' : 'tempo-slot').append($('tempo'));
    settle();

    return {
      width: settle,
      state(next) {
        state = next;
        heardStateAt = performance.now();
        const { value, note } = bpmText(next);
        setText($('bpm'), value);
        setText($('bpm-note'), note);
      },
      tick(now) {
        if (!['tempo', 'flashes'].includes(ctx.stage.now.panel)) return;
        const { bar } = beatPulse(ctx.isLive() ? state : null, heardStateAt, now);
        if (bar === lit) return;
        lit = bar;
        dots.forEach((dot, i) => dot.classList.toggle('on', i === bar));
      },
    };
  },
};
