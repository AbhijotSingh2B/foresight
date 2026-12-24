import { $, make, setText } from '../../core/dom.js';
import { systemView } from '../../core/format.js';
import { icon } from '../../core/icons.js';
import { loadView } from '../../core/markup.js';
import { momentText, songText } from '../../core/status.js';
import { segmented } from '../../ui/segmented.js';

const firstSentence = (text) => /^.*?[.;](?=\s|$)/.exec(text)?.[0].slice(0, -1) ?? text;

export default {
  id: 'style',
  name: 'Style',
  icon: 'style',
  places: ['pc', 'phone'],
  view: `
    <div class="style-list" id="systems"></div>
    <div class="style-now" aria-live="polite">
      <p class="hint" id="system-hint"></p>
      <button type="button" class="b" id="remember" hidden>Remember for this song</button>
    </div>
    <p class="hint" id="style-facts"><span id="moment"></span><span id="effect-name"></span><span id="song-learning"></span><span id="song-source"></span></p>
    <div class="build" id="build" role="progressbar" aria-label="Build-up" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0"><div class="build-fill" id="build-fill"></div></div>`,

  mount(ctx) {
    const { sync, resets } = ctx.settings;
    let names = [];
    let choice = 'auto';
    let rememberOn = true;

    function choose(id) {
      choice = id;
      sync.edit('system', id);
      ctx.send({ type: 'system', id });
      resets.refresh();
    }
    const list = segmented($('systems'), {
      name: 'system',
      label: 'Light style',
      options: [],
      onChange: choose,
      render(face, option) {
        face.title = option.description;
        const about = make('span', 'dim', firstSentence(option.description));
        if (option.value === 'auto') about.id = 'auto-playing';
        face.append(make('b', '', option.label), about);
        loadView(icon('check'), face);
      },
    });
    $('remember').addEventListener('click', () => ctx.send({ type: 'remember', on: rememberOn }));
    resets.add({
      id: 'system',
      name: 'light style',
      differs: () => choice !== 'auto',
      reset: () => {
        list.set('auto');
        choose('auto');
      },
    });
    resets.addSection({ name: 'Style', host: $('pop-reset-style'), ids: ['system'], ask: false });

    return {
      hello(message) {
        names = message.systems ?? [];
        list.setOptions([{ value: 'auto', label: 'Auto', description: 'Follows the song' }, ...names.map(({ id, name, description = '' }) => ({ value: id, label: name, description }))]);
      },
      state(state) {
        const song = songText(state);
        setText($('moment'), momentText(state));
        setText($('effect-name'), state.effect ? `${state.strobing ? 'Strobing, ' : ''}${state.effect}` : '');
        setText($('song-learning'), song.learning);
        setText($('song-source'), song.source ? `From ${song.source}` : '');
        const building = state.moment === 'build' ? Math.max(0, Math.min(1, Number(state.build) || 0)) : 0;
        $('build').classList.toggle('idle', state.moment !== 'build');
        $('build').setAttribute('aria-valuenow', String(Math.round(building * 100)));
        $('build-fill').style.transform = `scaleX(${building})`;
        if (!state.system) return;
        const { system } = sync.merge({ system: state.system.choice });
        if (system !== undefined) list.set((choice = system));
        const { text, button } = systemView(state.system, names);
        setText($('system-hint'), text);
        $('remember').hidden = !button;
        if (button) setText($('remember'), button);
        rememberOn = state.system.by === 'you';
        const playing = names.find(({ id }) => id === state.system.active)?.name;
        if ($('auto-playing')) setText($('auto-playing'), choice === 'auto' && playing ? `Playing ${playing}` : 'Follows the song');
      },
    };
  },
};
