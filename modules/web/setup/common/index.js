// The settings people reach for most: streaming, Delayed mode, power, song info and the phone remote.
import { $ } from '../../core/dom.js';
import { segmented } from '../../ui/segmented.js';
import { serverSwitch } from '../../ui/switch.js';
import { createDelay } from './delay.js';
import { createPhone } from './phone.js';
import { createPower } from './power.js';
import view from './view.js';

const SCRIPTS = [
  { value: 'any', label: 'As found' },
  { value: 'native', label: 'ਪੰਜਾਬੀ / हिन्दी' },
  { value: 'roman', label: 'English' },
];

const COVERS = [
  { value: 'youtube', label: 'YouTube + iTunes' },
  { value: 'itunesonly', label: 'iTunes' },
  { value: 'coverart', label: 'Art Archive' },
  { value: 'player', label: "Player's own" },
];

export default {
  id: 'common',
  name: 'Common',
  icon: 'common',
  about: 'Streaming, delay, phone',
  view,
  mount(ctx) {
    const { sync, resets } = ctx.settings;
    const { send } = ctx;
    const output = serverSwitch($('output-switch-common'), { sync, send: (on) => send({ type: 'output', on }) });
    const genre = serverSwitch($('genre-switch'), { sync, send: (on) => send({ type: 'genreLookup', on }) });
    const lyrics = serverSwitch($('lyrics-switch'), { sync, send: (on) => send({ type: 'lyricsLookup', on }) });
    const script = segmented($('lyric-script'), { name: 'lyricScript', label: 'Lyrics letters', options: SCRIPTS, onChange: (value) => send({ type: 'lyricsScript', script: value }) });
    const lrcmux = serverSwitch($('lrcmux-switch'), { sync, send: (on) => send({ type: 'lyricsFallback', on }) });
    let source = 'youtube';
    const useCovers = (value) => send({ type: 'coverSource', source: value });
    const covers = segmented($('cover-source'), { name: 'coverSource', label: 'Cover pictures from', options: COVERS, onChange: useCovers });
    const parts = [createDelay(ctx), createPower(ctx), createPhone(ctx)];

    resets.add({ id: 'genreLookup', name: 'genre lookup', host: $('rh-genreLookup'), differs: () => !genre.on, reset: () => genre.set(true) });
    resets.add({ id: 'lyricsFallback', name: 'lrcmux', host: $('rh-lyricsFallback'), differs: () => !lrcmux.on, reset: () => lrcmux.set(true) });
    resets.add({ id: 'lyricsLookup', name: 'lyrics', host: $('rh-lyricsLookup'), differs: () => !lyrics.on, reset: () => lyrics.set(true) });

    resets.add({ id: 'coverSource', name: 'cover pictures', host: $('rh-coverSource'), differs: () => source !== 'youtube', reset: () => useCovers('youtube') });

    return {
      hello(message) {
        // What is sent to outside services is decided on the PC only.
        $('genre-switch').disabled = $('lyrics-switch').disabled = $('lrcmux-switch').disabled = Boolean(message.isPhone);
        for (const input of $('cover-source').querySelectorAll('input')) input.disabled = Boolean(message.isPhone);
        for (const part of parts) part.hello?.(message);
      },
      state(state) {
        if (state.wled) output.follow(state.wled.output);
        if (state.genre) genre.follow(state.genre.on);
        if (state.covers) {
          source = state.covers.source;
          covers.set(source);
        }
        if (state.lyrics) {
          lyrics.follow(state.lyrics.on);
          lrcmux.follow(state.lyrics.fallback);
          script.set(state.lyrics.script);
        }
        for (const part of parts) part.state(state);
      },
    };
  },
};
