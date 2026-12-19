import { $, setText } from './dom.js';
import { sameValue } from './resets.js';
import { BatchSender } from './sync.js';

const RANGE = { min: -300, max: 300 };
const LIVE_NOTE = "Live mode can't run ahead of the sound.";

// Server clock minus page clock, from the ping that came back fastest.
export class ClockOffset {
  constructor(now = () => Date.now()) {
    this.now = now;
    this.offset = 0;
    this.bestRtt = Infinity;
  }

  /** `sent` is this page's time when the ping left; `server` the server's time when it answered. */
  sample(sent, server) {
    const received = this.now();
    const rtt = received - sent;
    if (rtt < 0 || rtt >= this.bestRtt) return;
    this.bestRtt = rtt;
    this.offset = server - (sent + rtt / 2);
  }

  /** A server-clock time as this page's Date.now() time. */
  local(serverMs) {
    return serverMs - this.offset;
  }
}

// The click plan for one sync check: page-clock times in ms for each beat on the server's grid.
export function clickTimes({ start, periodMs, durationMs }, offset) {
  const out = [];
  for (let t = 0; t < durationMs; t += periodMs) out.push(offset.local(start + t));
  return out;
}

/** The Setup "Light timing" section: one slider for the mode in force, nudge buttons and the sync check. */
export function createTiming({ send, resets, isPhone = () => false }) {
  const box = $('timing-box');
  const input = $('timing-ms');
  const clock = new ClockOffset();
  let mode = 'live';
  let value = { live: 0, delayed: 0 };
  let defaults = { live: 0, delayed: 0 };
  let editedAt = -Infinity;
  let audio = null;
  let playedId = 0;
  let checking = false;

  const min = () => (mode === 'live' ? 0 : RANGE.min);
  const clamp = (ms) => Math.max(min(), Math.min(RANGE.max, Math.round(ms)));

  function paint() {
    const ms = value[mode];
    input.min = String(min());
    input.value = String(ms);
    input.style.setProperty('--fill', `${((ms - min()) / (RANGE.max - min())) * 100}%`);
    setText($('o-timing-ms'), `${ms > 0 ? '+' : ''}${ms} ms`);
    setText($('timing-mode'), mode === 'live' ? 'Live' : 'Delayed');
    $('timing-note').hidden = mode !== 'live';
    $('timing-minus').disabled = ms <= min();
    $('timing-plus').disabled = ms >= RANGE.max;
    resets.refresh();
  }

  // Throttled while dragging and exact on release, like the other sliders.
  const sender = new BatchSender((patch) => {
    for (const [m, ms] of Object.entries(patch)) send({ type: 'timing', mode: m, ms });
  });

  function set(ms) {
    value[mode] = clamp(ms);
    editedAt = performance.now();
    paint();
    sender.push({ [mode]: value[mode] });
  }

  input.addEventListener('input', () => set(Number(input.value)));
  input.addEventListener('change', () => sender.flush());
  for (const [id, step] of [['timing-minus', -10], ['timing-plus', 10]]) {
    $(id).addEventListener('click', () => {
      set(value[mode] + step);
      sender.flush();
    });
  }

  function ping() {
    send({ type: 'ping', t: Date.now() });
  }

  function click(when) {
    const osc = audio.createOscillator();
    const gain = audio.createGain();
    osc.frequency.value = 1000;
    gain.gain.setValueAtTime(0.0001, when);
    gain.gain.exponentialRampToValueAtTime(0.5, when + 0.002);
    gain.gain.exponentialRampToValueAtTime(0.0001, when + 0.04);
    osc.connect(gain).connect(audio.destination);
    osc.start(when);
    osc.stop(when + 0.05);
  }

  function schedule(plan) {
    const nowLocal = Date.now();
    const base = audio.currentTime;
    for (const at of clickTimes(plan, clock)) {
      const ahead = (at - nowLocal) / 1000;
      if (ahead >= 0) click(base + ahead);
    }
  }

  const button = $('sync-check');
  button.addEventListener('click', () => {
    if (!checking) {
      audio ??= new (window.AudioContext ?? window.webkitAudioContext)();
      audio.resume?.();
      for (let i = 0; i < 5; i++) setTimeout(ping, i * 120);
    }
    send({ type: 'syncCheck', on: !checking });
  });

  resets.add({
    id: 'timing',
    name: 'light timing',
    host: $('rh-timing'),
    differs: () => !sameValue(value.live, defaults.live) || !sameValue(value.delayed, defaults.delayed),
    reset: () => {
      for (const m of ['live', 'delayed']) value[m] = defaults[m];
      sender.push({ ...defaults });
      sender.flush();
      editedAt = performance.now();
      paint();
    },
  });
  resets.addSection({ name: 'Light timing', host: box, ids: ['timing'] });
  setInterval(() => { if (!box.hidden) ping(); }, 30_000);

  return {
    applyHello(message) {
      box.hidden = isPhone() || !message.defaults?.timing;
      const d = message.defaults?.timing;
      if (d) defaults = { live: Number(d.live) || 0, delayed: Number(d.delayed) || 0 };
      if (!box.hidden) ping();
    },
    applyState(state) {
      if (box.hidden || !state.timing) return;
      const held = performance.now() - editedAt < 1500;
      mode = state.timing.mode === 'delayed' ? 'delayed' : 'live';
      if (!held) value = { live: state.timing.live, delayed: state.timing.delayed };
      paint();
      const sc = state.syncCheck;
      checking = Boolean(sc?.on);
      button.setAttribute('aria-pressed', String(checking));
      setText(button, checking ? 'Stop sync check' : 'Sync check');
      if (checking && audio && sc.id !== playedId) {
        playedId = sc.id;
        schedule(sc);
      }
    },
    applyPong(message) {
      clock.sample(message.t, message.server);
    },
  };
}
