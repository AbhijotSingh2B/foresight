import { $, setText } from '../../core/dom.js';
import { sameValue } from '../../core/resets.js';
import { BatchSender } from '../../core/sync.js';
import { measureLag, micResultText } from './mic-sync.js';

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
  let range = { min: 0, max: 0 }; // from the server's hello
  let clicks = [];
  let delayActive = 0; // Delayed mode's seconds in force, from state.delay
  let mic = null; // the microphone check while it listens: only click times are kept
  let workletReady = false;
  let starting = null; // the microphone check still being set up; cleared to call it off

  const min = () => (mode === 'live' ? 0 : range.min);
  const clamp = (ms) => Math.max(min(), Math.min(range.max, Math.round(ms)));

  function paint() {
    const ms = value[mode];
    input.min = String(min());
    input.max = String(range.max);
    input.value = String(ms);
    input.style.setProperty('--fill', `${((ms - min()) / (range.max - min())) * 100}%`);
    setText($('o-timing-ms'), `${ms > 0 ? '+' : ''}${ms} ms`);
    setText($('timing-mode'), mode === 'live' ? 'Live' : 'Delayed');
    $('timing-note').hidden = mode !== 'live';
    $('timing-minus').disabled = ms <= min();
    $('timing-plus').disabled = ms >= range.max;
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
    clicks.push(osc);
  }

  // The whole plan is queued at once, so stopping early has to silence the clicks still to come.
  function silence() {
    for (const osc of clicks) osc.stop();
    clicks = [];
  }

  function schedule(plan) {
    const nowLocal = Date.now();
    const base = audio.currentTime;
    for (const at of clickTimes(plan, clock)) {
      const ahead = (at - nowLocal) / 1000;
      if (ahead >= 0) {
        click(base + ahead);
        mic?.clicks.push(base + ahead);
      }
    }
  }

  const micButton = $('sync-mic');
  const micResult = $('sync-mic-result');

  function showResult(text) {
    setText(micResult, text);
    micResult.hidden = !text;
  }

  function paintMic() {
    const on = Boolean(mic || starting);
    micButton.setAttribute('aria-pressed', String(on));
    setText(micButton, on ? 'Stop measuring' : 'Measure with microphone');
  }

  function stopMic() {
    if (!mic) return;
    clearTimeout(mic.timer);
    mic.node.port.onmessage = null;
    mic.source.disconnect();
    mic.node.disconnect();
    for (const track of mic.stream.getTracks()) track.stop();
    const done = mic;
    mic = null;
    paintMic();
    return done;
  }

  // The clicks keep coming for the delay after the check stops (they go through the cable too).
  function finishMic() {
    if (!mic || mic.finishing) return;
    mic.finishing = true;
    const waitMs = (mic.delay + 0.6) * 1000;
    mic.timer = setTimeout(() => {
      const done = stopMic();
      const result = measureLag({ clicks: done.clicks, onsets: done.onsets, delay: done.delay, inputLatency: done.inputLatency, periodMs: done.periodMs });
      const was = value[done.mode];
      if (result.ok && mode === done.mode) {
        set(result.ms);
        sender.flush();
      }
      showResult(micResultText(result, { set: value[done.mode], was }));
    }, waitMs);
  }

  async function startMic() {
    if (!navigator.mediaDevices?.getUserMedia || !window.AudioWorkletNode) return showResult(micResultText({ ok: false, problem: 'unsupported' }));
    audio ??= new (window.AudioContext ?? window.webkitAudioContext)();
    const attempt = {};
    starting = attempt;
    paintMic();
    let stream;
    const release = () => {
      for (const track of stream?.getTracks() ?? []) track.stop();
    };
    try {
      await audio.resume?.();
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
      if (starting === attempt && !workletReady) {
        await audio.audioWorklet.addModule(new URL('./mic-worklet.js', import.meta.url));
        workletReady = true;
      }
    } catch (err) {
      release();
      if (starting !== attempt) return;
      starting = null;
      paintMic();
      return showResult(micResultText({ ok: false, problem: err?.name === 'NotAllowedError' || err?.name === 'SecurityError' ? 'denied' : 'unsupported' }));
    }
    if (starting !== attempt) return release(); // stopped while starting
    starting = null;
    const source = audio.createMediaStreamSource(stream);
    const band = audio.createBiquadFilter(); // the click is a 1 kHz beep: keep that band, drop the rest of the room
    band.type = 'bandpass';
    band.frequency.value = 1000;
    band.Q.value = 1.5;
    const node = new AudioWorkletNode(audio, 'mic-clicks');
    const mute = audio.createGain();
    mute.gain.value = 0;
    source.connect(band).connect(node).connect(mute).connect(audio.destination);
    const latency = stream.getAudioTracks()[0]?.getSettings?.().latency;
    mic = {
      stream, source, node, clicks: [], onsets: [], mode, delay: mode === 'delayed' ? delayActive : 0,
      inputLatency: Number.isFinite(latency) ? latency : 0.01, periodMs: 500, started: false, finishing: false, timer: null,
    };
    node.port.onmessage = (event) => mic?.onsets.push(event.data);
    mic.timer = setTimeout(() => {
      if (mic && !mic.started) {
        stopMic();
        showResult("Sync check didn't start, so there was nothing to measure.");
      }
    }, 4000);
    paintMic();
    showResult('Listening for the clicks. Keep the room quiet for about 20 seconds.');
    for (let i = 0; i < 5; i++) setTimeout(ping, i * 120);
    if (!checking) send({ type: 'syncCheck', on: true });
  }

  micButton.addEventListener('click', () => {
    if (starting) { // nothing is listening yet and no check has been asked for
      starting = null;
      paintMic();
      showResult('');
      return;
    }
    if (mic) {
      stopMic();
      showResult('');
      if (checking) send({ type: 'syncCheck', on: false });
      return;
    }
    startMic();
  });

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
      box.hidden = isPhone() || !message.defaults?.timing || !message.timingRange;
      if (message.timingRange) range = message.timingRange;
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
      delayActive = Number(state.delay?.active) || 0;
      const sc = state.syncCheck;
      checking = Boolean(sc?.on);
      if (!checking && clicks.length) silence();
      button.setAttribute('aria-pressed', String(checking));
      setText(button, checking ? 'Stop sync check' : 'Sync check');
      if (checking && audio && sc.id !== playedId) {
        playedId = sc.id;
        if (mic) {
          mic.started = true;
          mic.periodMs = sc.periodMs ?? 500;
          clearTimeout(mic.timer);
        }
        schedule(sc);
      }
      if (!checking && mic?.started) finishMic();
    },
    applyPong(message) {
      clock.sample(message.t, message.server);
    },
  };
}
