import { $, make, setText } from './dom.js';
import { segmented } from './segmented.js';
import { BatchSender, SettingSync } from './sync.js';
import { accentFor, isHex } from './color.js';
import { effectOptions, lookActive, powerView, systemView } from './format.js';

const SLIDERS = ['brightness', 'energy', 'strobePower'];
const LED_TYPES = [
  { value: 'follow', label: 'Follow ESP32' },
  { value: 'ws2812b', label: 'WS2812B' },
  { value: 'sk6812', label: 'SK6812' },
  { value: 'sk6812rgbw', label: 'SK6812 RGBW' },
];

export function createControls({ send }) {
  const sync = new SettingSync();
  const sender = new BatchSender((settings) => send({ type: 'set', settings }));
  const shown = {};
  const widgets = {};
  let looks = [];
  let themes = [];

  function edit(key, value) {
    shown[key] = value;
    sync.edit(key, value);
    sender.push({ [key]: value });
    paintLooks();
  }

  function setAndEdit(key, value) {
    widgets[key]?.set(value);
    edit(key, value);
  }

  for (const key of SLIDERS) {
    const input = $(`s-${key}`);
    const output = $(`o-${key}`);
    const paint = (value) => {
      input.value = value;
      setText(output, `${Math.round(value * 100)}%`);
      input.style.setProperty('--fill', `${value * 100}%`);
    };
    input.addEventListener('input', () => {
      const value = Number(input.value);
      paint(value);
      edit(key, value);
    });
    widgets[key] = { set: paint };
  }

  widgets.strobeMode = segmented($('strobe-mode'), {
    name: 'strobeMode',
    label: 'Strobe mode',
    options: [{ value: 'off', label: 'Off' }, { value: 'soft', label: 'Soft' }, { value: 'full', label: 'Full' }],
    onChange: (value) => {
      edit('strobeMode', value);
      paintWarning();
    },
  });
  widgets.theme = segmented($('themes'), { name: 'theme', label: 'Theme', options: [], onChange: (value) => { edit('theme', value); paintAccent(); }, render: renderSwatch });
  widgets.effect = segmented($('effects'), { name: 'effect', label: 'Effect', options: [], onChange: (value) => edit('effect', value) });

  widgets.strobePattern = segmented($('strobe-patterns'), {
    name: 'strobePattern',
    label: 'Strobe pattern',
    options: [],
    onChange: (value) => {
      edit('strobePattern', value);
      paintPattern();
    },
  });
  const stepButtons = Array.from({ length: 16 }, (_, i) => {
    const button = make('button', 'step', i % 4 === 0 ? String(i / 4 + 1) : '');
    button.type = 'button';
    button.setAttribute('aria-label', `Beat ${Math.floor(i / 4) + 1}, step ${(i % 4) + 1}`);
    button.addEventListener('click', () => {
      const steps = [...shown.strobeSteps];
      steps[i] = steps[i] === 'x' ? '.' : 'x';
      setAndEdit('strobeSteps', steps.join(''));
    });
    return button;
  });
  $('steps').append(...stepButtons);
  widgets.strobeSteps = { set: (steps) => stepButtons.forEach((button, i) => button.setAttribute('aria-pressed', String(steps[i] === 'x'))) };
  function paintPattern() {
    $('steps-box').hidden = shown.strobePattern !== 'custom';
  }

  const autoStrobe = $('auto-strobe');
  autoStrobe.addEventListener('change', () => edit('autoStrobe', autoStrobe.checked));
  widgets.autoStrobe = { set: (value) => { autoStrobe.checked = Boolean(value); } };

  function renderSwatch(face, option) {
    face.classList.add('swatch-face');
    const stripe = make('span', 'swatch');
    for (const color of option.colors) {
      const part = make('span');
      part.style.backgroundColor = isHex(color) ? color : '#000';
      stripe.append(part);
    }
    face.append(stripe, make('span', 'swatch-name', option.label));
  }

  const strobeWarning = $('strobe-warning');
  function paintWarning() {
    strobeWarning.hidden = shown.strobeMode !== 'full';
  }

  const lookBox = $('looks');
  function paintLooks() {
    [...lookBox.children].forEach((button, i) => {
      button.setAttribute('aria-pressed', String(lookActive(looks[i], shown)));
    });
  }
  function paintAccent() {
    const theme = themes.find((item) => item.id === shown.theme);
    const { hex, rgb } = accentFor(theme?.colors);
    const style = document.documentElement.style;
    style.setProperty('--accent', hex);
    style.setProperty('--accent-soft', `rgba(${rgb.join(',')},0.16)`);
  }

  const systems = segmented($('systems'), {
    name: 'system',
    label: 'System',
    options: [],
    onChange: (id) => {
      sync.edit('system', id);
      send({ type: 'system', id });
    },
  });
  let systemNames = [];
  let rememberOn = true;
  $('remember').addEventListener('click', () => send({ type: 'remember', on: rememberOn }));
  function applySystem(system) {
    const { system: choice } = sync.merge({ system: system.choice });
    if (choice !== undefined) systems.set(choice);
    const { text, button } = systemView(system, systemNames);
    setText($('system-hint'), text);
    $('remember').hidden = !button;
    if (button) setText($('remember'), button);
    rememberOn = system.by === 'you';
    $('pattern-legacy').hidden = system.active !== 'legacy';
  }
  const genreSwitch = $('genre-switch');
  genreSwitch.addEventListener('change', () => {
    sync.edit('genreLookup', genreSwitch.checked);
    send({ type: 'genreLookup', on: genreSwitch.checked });
  });

  const output = $('output-switch');
  output.addEventListener('change', () => {
    sync.edit('output', output.checked);
    send({ type: 'output', on: output.checked });
  });
  const ledType = segmented($('led-type'), {
    name: 'ledType',
    label: 'Simulated LED type',
    options: LED_TYPES,
    onChange: (value) => {
      sync.edit('ledType', value);
      send({ type: 'sim', typeId: value === 'follow' ? null : value });
    },
  });
  const powerInput = $('power-limit');
  function paintPower({ max, value, label, hint }) {
    const min = Math.min(200, max);
    powerInput.min = min;
    powerInput.max = max;
    powerInput.value = value;
    powerInput.style.setProperty('--fill', `${max > min ? ((value - min) / (max - min)) * 100 : 100}%`);
    setText($('o-power-limit'), label);
    setText($('power-hint'), hint);
  }
  let power = null;
  powerInput.addEventListener('input', () => {
    const value = Number(powerInput.value);
    const milliamps = value >= Number(powerInput.max) ? 0 : value;
    sync.edit('powerLimit', milliamps);
    send({ type: 'powerLimit', milliamps });
    paintPower(powerView({ ...power, limit: milliamps }));
  });
  const phoneSwitch = $('phone-switch');
  phoneSwitch.addEventListener('change', () => {
    sync.edit('phone', phoneSwitch.checked);
    send({ type: 'phone', on: phoneSwitch.checked });
  });

  function applySettings(settings) {
    const accepted = sync.merge(settings);
    Object.assign(shown, accepted);
    for (const [key, value] of Object.entries(accepted)) widgets[key]?.set(value);
    paintWarning();
    paintLooks();
    paintAccent();
    paintPattern();
  }

  function applyPhone(phone) {
    if (!phone) return;
    const { on } = sync.merge({ phone: Boolean(phone.on) });
    if (on !== undefined) phoneSwitch.checked = on;
    const info = $('phone-info');
    info.hidden = !(phone.on && phone.url);
    setText($('phone-url'), phone.url ?? '');
    setText($('phone-pin'), phone.pin ?? '');
  }

  return {
    applyHello(message) {
      themes = (message.themes ?? []).filter((theme) => theme?.id);
      looks = (message.presets ?? []).filter((look) => look?.id);
      widgets.theme.setOptions(themes.map((theme) => ({ value: theme.id, label: theme.name ?? theme.id, colors: theme.colors ?? [] })));
      widgets.effect.setOptions(effectOptions(message.effects));
      widgets.strobePattern.setOptions((message.strobePatterns ?? []).map(({ id, name }) => ({ value: id, label: name })));
      lookBox.replaceChildren(
        ...looks.map((look) => {
          const button = make('button', 'chip', look.name ?? look.id);
          button.type = 'button';
          button.addEventListener('click', () => {
            for (const [key, value] of Object.entries(look.settings ?? {})) setAndEdit(key, value);
            paintWarning();
            paintAccent();
            paintPattern();
          });
          return button;
        }),
      );
      systemNames = message.systems ?? [];
      systems.setOptions([{ value: 'auto', label: 'Auto' }, ...systemNames.map(({ id, name }) => ({ value: id, label: name }))]);
      genreSwitch.disabled = Boolean(message.isPhone);
      $('pc-only').hidden = Boolean(message.isPhone);
      applySettings(message.settings ?? {});
      applyPhone(message.phone);
    },
    applySettings,
    applyState(state) {
      if (state.wled) {
        const { output: on } = sync.merge({ output: Boolean(state.wled.output) });
        if (on !== undefined) output.checked = on;
      }
      if (state.sim) {
        const { ledType: type } = sync.merge({ ledType: state.sim.following ? 'follow' : state.sim.typeId });
        if (type !== undefined) ledType.set(type);
      }
      if (state.system) applySystem(state.system);
      if (state.genre) {
        const { genreLookup } = sync.merge({ genreLookup: state.genre.on });
        if (genreLookup !== undefined) genreSwitch.checked = genreLookup;
      }
      if (state.power) {
        power = state.power;
        const { powerLimit: limit } = sync.merge({ powerLimit: state.power.limit });
        if (limit !== undefined) paintPower(powerView(state.power));
      }
      applyPhone(state.phone);
    },
  };
}
