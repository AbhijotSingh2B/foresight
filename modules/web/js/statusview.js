import { $, make, setText } from './dom.js';
import { beatPulse, bpmText, currentText, espText, momentText, problems, songText, soundText } from './status.js';

export function createStatusView() {
  const banner = $('banner');
  const beatLight = $('beat-light');
  const build = $('build');
  const buildFill = $('build-fill');
  let state = null;
  let receivedAt = 0;
  let connection = 'connecting';
  let lastLevel = -1;
  let lastBannerKey = '';
  const calm = matchMedia('(prefers-reduced-motion: reduce)');

  function paintBanner() {
    const list = problems(connection, state);
    const key = list.map((item) => `${item.id}:${item.text}`).join('|');
    if (key === lastBannerKey) return;
    lastBannerKey = key;
    banner.replaceChildren(...list.map((item) => make('p', `banner-line ${item.level}`, item.text)));
    banner.hidden = list.length === 0;
    banner.setAttribute('role', connection === 'lost' ? 'alert' : 'status');
  }

  function paintState() {
    const song = songText(state);
    setText($('song-title'), song.title);
    setText($('song-artist'), song.artist);
    setText($('song-learning'), song.learning);
    const bpm = bpmText(state);
    setText($('bpm'), bpm.value);
    setText($('bpm-note'), bpm.note);
    setText($('moment'), momentText(state));
    setText($('effect-name'), state.effect ? `${state.strobing ? 'Strobing, ' : ''}${state.effect}` : '');
    const progress = state.moment === 'build' ? Math.max(0, Math.min(1, Number(state.build) || 0)) : 0;
    build.classList.toggle('idle', state.moment !== 'build');
    build.setAttribute('aria-valuenow', String(Math.round(progress * 100)));
    buildFill.style.transform = `scaleX(${progress})`;
    setText($('esp-status'), espText(state.wled));
    setText($('sound-status'), soundText(state.audio));
    const current = currentText(state.sim);
    setText($('current-value'), current.value);
    setText($('current-note'), current.note);
    $('current-note').hidden = !current.note;
  }

  return {
    apply(next) {
      state = next;
      receivedAt = performance.now();
      document.body.removeAttribute('data-waiting');
      paintState();
      paintBanner();
    },
    setConnection(next) {
      connection = next;
      document.body.toggleAttribute('data-offline', next !== 'live');
      paintBanner();
    },
    beat(now) {
      const { level, accent } = beatPulse(connection === 'live' ? state : null, receivedAt, now);
      const quantized = Math.round(level * 20) + (accent ? 100 : 0);
      if (quantized === lastLevel) return;
      lastLevel = quantized;
      beatLight.style.opacity = calm.matches ? (level > 0.5 ? '0.7' : '0.2') : String(0.12 + level * 0.88);
      beatLight.classList.toggle('accent', accent);
    },
    get ledfxActive() {
      return Boolean(state?.ledfx?.active);
    },
    get espSending() {
      return state?.wled?.output ?? null;
    },
    get espConnected() {
      return state?.wled?.connected ?? null;
    },
  };
}
