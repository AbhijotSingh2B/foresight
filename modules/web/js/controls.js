import { $, make, setText } from './dom.js';
import { segmented } from './segmented.js';
import { BatchSender, SettingSync } from './sync.js';
import { isHex } from './color.js';
import { editorHint, effectOptions, flashText, lookActive, patternSteps, powerView, systemView } from './format.js';
import { delayText } from './status.js';

const SLIDERS = ['brightness', 'energy', 'strobePower'];
const DELAY_RANGE = { min: 0.5, max: 3, fallback: 1.5 };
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
  let systemChoice = 'auto';
  let patterns = [];
  let bpm = 0;
  let delayOn = false;
  let delaySeconds = DELAY_RANGE.fallback;
  let isPhone = false;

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
      paintPattern();
    },
  });
  widgets.theme = segmented($('themes'), { name: 'theme', label: 'Light theme', options: [], onChange: (value) => edit('theme', value), render: renderSwatch });
  widgets.effect = segmented($('effects'), { name: 'effect', label: 'Effect', options: [], onChange: (value) => edit('effect', value) });

  const minis = new Map();
  function renderPattern(face, option) {
    const mini = make('span', 'mini');
    mini.setAttribute('aria-hidden', 'true');
    const cells = Array.from({ length: 16 }, () => make('i'));
    mini.append(...cells);
    minis.set(option.value, { cells, steps: option.steps });
    face.append(make('span', 'pn2', option.label), mini);
    paintMini(option.value);
  }
  function paintMini(id) {
    const mini = minis.get(id);
    if (!mini) return;
    const steps = patternSteps(id, patterns, shown.strobeSteps) ?? '';
    mini.cells.forEach((cell, i) => cell.classList.toggle('on', steps[i] === 'x'));
  }
  widgets.strobeShape = segmented($('strobe-shapes'), {
    name: 'strobeShape',
    label: 'Strobe shape',
    options: [],
    onChange: (value) => edit('strobeShape', value),
  });
  widgets.strobePattern = segmented($('strobe-patterns'), {
    name: 'strobePattern',
    label: 'Strobe pattern',
    options: [],
    onChange: (value) => {
      edit('strobePattern', value);
      paintPattern();
    },
    render: renderPattern,
  });
  const stepButtons = [];
  for (let beat = 0; beat < 4; beat++) {
    const group = make('div', 'beat');
    group.setAttribute('role', 'group');
    group.setAttribute('aria-label', `Beat ${beat + 1}`);
    group.append(make('span', 'beat-label', `Beat ${beat + 1}`));
    for (let step = 0; step < 4; step++) {
      const i = beat * 4 + step;
      const button = make('button', 'step');
      button.type = 'button';
      button.setAttribute('aria-label', `Beat ${beat + 1}, step ${step + 1}`);
      button.setAttribute('aria-pressed', 'false');
      button.addEventListener('click', () => {
        const base = patternSteps(shown.strobePattern, patterns, shown.strobeSteps) ?? shown.strobeSteps ?? '.'.repeat(16);
        const steps = base.split('');
        steps[i] = steps[i] === 'x' ? '.' : 'x';
        if (shown.strobePattern !== 'custom') setAndEdit('strobePattern', 'custom');
        setAndEdit('strobeSteps', steps.join(''));
        paintPattern();
      });
      stepButtons.push(button);
      group.append(button);
    }
    $('steps').append(group);
  }
  widgets.strobeSteps = { set: () => paintPattern() };
  let lastStep = -1;
  function paintPattern() {
    const steps = patternSteps(shown.strobePattern, patterns, shown.strobeSteps);
    const shownSteps = steps ?? shown.strobeSteps ?? '';
    stepButtons.forEach((button, i) => button.setAttribute('aria-pressed', String(shownSteps[i] === 'x')));
    setText($('editor-hint'), editorHint(shown.strobePattern, steps));
    paintMini('custom');
    paintFlash();
  }
  function paintFlash() {
    setText($('flash-text'), flashText(shown.strobeMode, patternSteps(shown.strobePattern, patterns, shown.strobeSteps), bpm));
  }
  function paintStep(beat) {
    const at = typeof beat === 'number' && bpm ? Math.floor(beat * 4) % 16 : -1;
    if (at === lastStep) return;
    lastStep = at;
    stepButtons.forEach((button, i) => button.setAttribute('data-cur', String(i === at)));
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
  const systems = segmented($('systems'), {
    name: 'system',
    label: 'System',
    options: [],
    onChange: (id) => {
      systemChoice = id;
      sync.edit('system', id);
      send({ type: 'system', id });
    },
    render: (face, option) => face.append(make('span', 'wn', option.label), make('span', 'wd', option.description ?? '')),
  });
  let systemNames = [];
  let rememberOn = true;
  $('remember').addEventListener('click', () => send({ type: 'remember', on: rememberOn }));
  function applySystem(system) {
    const { system: choice } = sync.merge({ system: system.choice });
    if (choice !== undefined) {
      systemChoice = choice;
      systems.set(choice);
    }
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

  const delaySwitch = $('delay-switch');
  const delayInput = $('delay-seconds');
  const delaySender = new BatchSender(() => send({ type: 'delay', on: delayOn, seconds: delaySeconds }));
  function paintDelaySeconds(seconds) {
    delayInput.value = seconds;
    delayInput.style.setProperty('--fill', `${((seconds - DELAY_RANGE.min) / (DELAY_RANGE.max - DELAY_RANGE.min)) * 100}%`);
    setText($('o-delay-seconds'), `${seconds.toFixed(1)} s`);
  }
  delaySwitch.addEventListener('change', () => {
    delayOn = delaySwitch.checked;
    sync.edit('delayOn', delayOn);
    delaySender.push({ on: delayOn });
  });
  delayInput.addEventListener('input', () => {
    delaySeconds = Math.round(Number(delayInput.value) * 10) / 10;
    sync.edit('delaySeconds', delaySeconds);
    paintDelaySeconds(delaySeconds);
    delaySender.push({ seconds: delaySeconds });
  });
  // The controls show only when this server offers Delayed mode, and never on a phone.
  function applyDelay(delay) {
    const box = $('delay-box');
    box.hidden = isPhone || !delay || typeof delay !== 'object';
    if (box.hidden) return;
    const merged = sync.merge({ delayOn: Boolean(delay.on), delaySeconds: Number(delay.seconds) || DELAY_RANGE.fallback });
    if (merged.delayOn !== undefined) {
      delayOn = merged.delayOn;
      delaySwitch.checked = delayOn;
    }
    if (merged.delaySeconds !== undefined) {
      delaySeconds = Math.min(DELAY_RANGE.max, Math.max(DELAY_RANGE.min, merged.delaySeconds));
      paintDelaySeconds(delaySeconds);
    }
    const problem = delay.problem ? String(delay.problem) : '';
    setText($('delay-problem'), problem);
    $('delay-problem').hidden = !problem;
    setText($('delay-state'), delayText(delay));
  }

  function applySettings(settings) {
    const accepted = sync.merge(settings);
    Object.assign(shown, accepted);
    for (const [key, value] of Object.entries(accepted)) widgets[key]?.set(value);
    paintWarning();
    paintLooks();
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
    systemLabel() {
      if (systemChoice === 'auto') return 'Auto';
      return systemNames.find(({ id }) => id === systemChoice)?.name ?? systemChoice;
    },
    applyHello(message) {
      const themes = (message.themes ?? []).filter((theme) => theme?.id);
      looks = (message.presets ?? []).filter((look) => look?.id);
      widgets.theme.setOptions(themes.map((theme) => ({ value: theme.id, label: theme.name ?? theme.id, colors: theme.colors ?? [] })));
      widgets.effect.setOptions(effectOptions(message.effects));
      patterns = (message.strobePatterns ?? []).filter((pattern) => pattern?.id);
      widgets.strobeShape.setOptions((message.strobeShapes ?? []).filter((s) => s?.id).map(({ id, name }) => ({ value: id, label: name ?? id })));
      minis.clear();
      widgets.strobePattern.setOptions(patterns.map(({ id, name, steps }) => ({ value: id, label: name ?? id, steps })));
      lookBox.replaceChildren(
        ...looks.map((look) => {
          const button = make('button', 'b chip', look.name ?? look.id);
          button.type = 'button';
          button.addEventListener('click', () => {
            for (const [key, value] of Object.entries(look.settings ?? {})) setAndEdit(key, value);
            paintWarning();
            paintPattern();
          });
          return button;
        }),
      );
      systemNames = message.systems ?? [];
      systems.setOptions([
        { value: 'auto', label: 'Auto', description: 'Follows the song' },
        ...systemNames.map(({ id, name, description }) => ({ value: id, label: name, description })),
      ]);
      isPhone = Boolean(message.isPhone);
      genreSwitch.disabled = isPhone;
      $('pc-only').hidden = isPhone;
      if (isPhone) $('delay-box').hidden = true;
      applySettings(message.settings ?? {});
      applyPhone(message.phone);
    },
    applySettings,
    applyState(state) {
      bpm = Number(state.bpm) || 0;
      paintStep(state.beat);
      paintFlash();
      applyDelay(state.delay);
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
