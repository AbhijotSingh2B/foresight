import { $, make, setText } from '../../core/dom.js';

export const MAX_SPEAKERS = 4;
export const MAX_DELAY_MS = 500;
const STATE_WORDS = { playing: 'Playing', missing: 'Not found, skipped until it is back', error: 'Problem', waiting: 'Waiting' };

/** The words under one speaker: how it is doing, from the server's state and detail. */
export function speakerStatus(item) {
  if (!item) return '';
  const word = STATE_WORDS[item.state] ?? 'Waiting';
  return item.detail && item.state !== 'playing' && item.state !== 'missing' ? `${word}: ${item.detail}` : word;
}

/** The list after ticking or unticking a device (at most four). */
export function withTicked(list, name, on) {
  const rest = list.filter((s) => s.name !== name);
  if (!on) return rest;
  if (rest.length >= MAX_SPEAKERS) return list;
  return [...rest, { name, delayMs: list.find((s) => s.name === name)?.delayMs ?? 0 }];
}

export function withDelay(list, name, delayMs) {
  const ms = Math.min(MAX_DELAY_MS, Math.max(0, Math.round(Number(delayMs) || 0)));
  return list.map((s) => (s.name === name ? { ...s, delayMs: ms } : s));
}

/** The words next to a speaker's Save timing button. */
export function presetText(preset) {
  if (!preset) return 'No timing saved';
  const ms = preset.delayedMs > 0 ? `+${preset.delayedMs}` : String(preset.delayedMs);
  return `Saved: ${preset.seconds} s, ${ms} ms`;
}

/** A short line for the whole card. */
export function speakersSummary(info) {
  if (!info) return '';
  if (!info.list.length) return 'Nothing ticked: sound plays on the Windows default speakers.';
  if (!info.cable) return 'Needs VB-CABLE to play to chosen speakers. Until it works, the Windows default plays.';
  if (info.usingDefault) return 'None of the ticked speakers is available, so the Windows default plays.';
  return '';
}

/**
 * The "Speakers" card in Setup, Music sources. PC only. Tick the outputs the PC plays to;
 * with two or more ticked, each gets a small extra delay so a wired speaker can wait for a laggier Bluetooth one.
 */
export function createSpeakers({ send, isPhone = () => false }) {
  const box = $('speakers-box');
  const rows = $('speakers-rows');
  const aligns = $('speakers-align');
  const sliders = $('speakers-sliders');
  const presets = $('speakers-presets');
  const presetRows = $('speakers-preset-rows');
  let list = [];
  let info = null;
  let editedAt = 0;
  let shape = '';
  let sliderShape = '';
  let presetShape = '';
  let timer = null;

  function commit(next) {
    list = next;
    editedAt = Date.now();
    paint();
    clearTimeout(timer);
    timer = setTimeout(() => send({ type: 'speakers', list }), 150);
  }

  function names() {
    const shown = (info?.devices ?? []).map((d) => ({ name: d.name, isDefault: d.default }));
    for (const s of list) if (!shown.some((d) => d.name === s.name)) shown.push({ name: s.name, isDefault: false, gone: true });
    return shown;
  }

  function paintRows() {
    const devices = names();
    const key = JSON.stringify(devices);
    const ticked = (name) => list.some((s) => s.name === name);
    if (key !== shape) {
      shape = key;
      rows.replaceChildren();
      for (const device of devices) {
        const label = make('label', 'speaker-row');
        const input = make('input');
        input.type = 'checkbox';
        input.dataset.name = device.name;
        input.addEventListener('change', () => commit(withTicked(list, device.name, input.checked)));
        const text = make('span', 'speaker-name', device.isDefault ? `${device.name} (Windows default)` : device.name);
        const state = make('span', 'hint speaker-state');
        state.dataset.state = device.name;
        label.append(input, text, state);
        rows.append(label);
      }
    }
    for (const input of rows.querySelectorAll('input')) {
      input.checked = ticked(input.dataset.name);
      input.disabled = !input.checked && list.length >= MAX_SPEAKERS;
    }
    for (const state of rows.querySelectorAll('.speaker-state')) {
      const item = info?.list?.find((s) => s.name === state.dataset.state);
      setText(state, ticked(state.dataset.state) ? speakerStatus(item ?? { state: 'waiting' }) : '');
    }
  }

  function paintAlign() {
    aligns.hidden = list.length < 2;
    const key = list.map((s) => s.name).join('|');
    if (key !== sliderShape) {
      sliderShape = key;
      sliders.replaceChildren();
      list.forEach((s, i) => {
        const wrap = make('div', 'slider');
        const head = make('div', 'slider-head');
        const label = make('label', '', s.name);
        label.htmlFor = `speaker-delay-${i}`;
        const out = make('output', '', `${s.delayMs} ms`);
        out.htmlFor = `speaker-delay-${i}`;
        head.append(label, out);
        const input = make('input');
        input.type = 'range';
        input.id = `speaker-delay-${i}`;
        input.min = '0';
        input.max = String(MAX_DELAY_MS);
        input.step = '5';
        input.value = String(s.delayMs);
        input.dataset.name = s.name;
        input.addEventListener('input', () => {
          out.textContent = `${input.value} ms`;
          commit(withDelay(list, s.name, input.value));
        });
        wrap.append(head, input);
        sliders.append(wrap);
      });
    }
  }

  function paint() {
    paintRows();
    paintAlign();
    const summary = speakersSummary(info ? { ...info, list } : null);
    setText($('speakers-state'), summary);
  }

  return {
    apply(next) {
      box.hidden = isPhone() || !next || typeof next !== 'object';
      if (box.hidden) return;
      info = next;
      if (Date.now() - editedAt > 1500) {
        list = next.list.map(({ name, delayMs }) => ({ name, delayMs }));
      }
      paint();
    },
  };
}
