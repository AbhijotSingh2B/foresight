import { $, make, setText } from './dom.js';
import { beatPulse, bpmText, connectionText, currentText, ddpLost, espText, momentText, problems, songText, soundText } from './status.js';

// What is wrong in bold, then what it means, quieter.
function bannerLine({ level, text }) {
  const [, what, rest] = /^(.+?\.)(?: (.+))?$/.exec(text) ?? [null, text, ''];
  const line = make('p', `banner-line ${level}`);
  line.append(make('strong', '', what), rest ? ` ${rest}` : '');
  return line;
}

export function createStatusView({ send = () => {} } = {}) {
  const ddpButton = $('ddp-reconnect');
  let lostSince = 0;
  ddpButton.addEventListener('click', () => send({ type: 'reconnectDdp' }));
  const banner = $('banner');
  const beatLight = $('beat-light');
  const build = $('build');
  const buildFill = $('build-fill');
  let state = null;
  let receivedAt = 0;
  let connection = 'connecting';
  let lastLevel = -1;
  let lastBannerKey = '';
  const barDots = Array.from({ length: 4 }, () => make('span'));
  $('bar-dots').append(...barDots);
  const calm = matchMedia('(prefers-reduced-motion: reduce)');

  function paintBanner() {
    const list = problems(connection, state);
    const key = list.map((item) => `${item.id}:${item.text}`).join('|');
    if (key === lastBannerKey) return;
    lastBannerKey = key;
    banner.replaceChildren(...list.map((item) => bannerLine(item)));
    banner.hidden = list.length === 0;
    banner.setAttribute('role', connection === 'lost' ? 'alert' : 'status');
  }

  function paintState() {
    const song = songText(state);
    const title = $('song-title');
    setText(title, song.title);
    title.title = song.title;
    title.dataset.size = song.title.length > 34 ? 'long' : song.title.length > 18 ? 'mid' : '';
    setText($('song-artist'), song.artist);
    setText($('song-album'), song.album);
    setText($('song-source'), song.source);
    document.body.dataset.song = state.song ? 'yes' : 'none';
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
    // An override shows at once; a missing stream waits 4 s so a start-up gap doesn't flash the button.
    if (!ddpLost(state.wled)) lostSince = 0;
    else lostSince ||= Date.now();
    ddpButton.hidden = !lostSince || (!state.wled.override && Date.now() - lostSince < 4000);
    setText($('sound-status'), soundText(state.audio));
    const current = currentText(state.sim);
    setText($('current-value'), current.value);
    setText($('current-note'), current.note);
    $('current-note').hidden = !current.note;
  }

  function paintConnection() {
    const { text, level } = connectionText(connection, state);
    setText($('conn-text'), text);
    $('conn-dot').dataset.level = level;
  }

  return {
    apply(next) {
      state = next;
      receivedAt = performance.now();
      document.body.removeAttribute('data-waiting');
      paintState();
      paintBanner();
      paintConnection();
    },
    setConnection(next) {
      connection = next;
      document.body.toggleAttribute('data-offline', next !== 'live');
      paintBanner();
      paintConnection();
    },
    beat(now) {
      const { level, accent, bar } = beatPulse(connection === 'live' ? state : null, receivedAt, now);
      const quantized = Math.round(level * 20) + (accent ? 100 : 0) + (bar + 1) * 1000;
      if (quantized === lastLevel) return;
      lastLevel = quantized;
      if (calm.matches) {
        beatLight.style.opacity = level > 0.5 ? '1' : '0.55';
        beatLight.style.transform = 'none';
      } else {
        beatLight.style.opacity = String(0.55 + level * 0.45);
        beatLight.style.transform = `scale(${(0.7 + level * 0.6).toFixed(2)})`;
      }
      beatLight.classList.toggle('accent', accent);
      barDots.forEach((dot, i) => dot.classList.toggle('on', i === bar && !calm.matches));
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
