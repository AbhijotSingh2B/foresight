import { $, make, setText } from './dom.js';
import { segmented } from './segmented.js';
import { BatchSender, SettingSync } from './sync.js';
import { isHex } from './color.js';
import { editorHint, effectOptions, flashText, lookActive, patternSteps, powerView, systemView } from './format.js';
import { airplayText, delayIndicator, delayText } from './status.js';
import { createSystemCards } from './system-cards.js';
import { createResets, sameValue, showDefaults } from './resets.js';
import { drawQr } from './qr.js';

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
  const resets = createResets();
  const cards = createSystemCards({ send, confirm: resets.confirm });
  let defaults = showDefaults();
  let limitNow = 0;

  function edit(key, value) {
    shown[key] = value;
    sync.edit(key, value);
    sender.push({ [key]: value });
    paintLooks();
    resets.refresh();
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

  const teachSwitch = $('teach-switch');
  // Not a normal setting: the server has its own message for it.
  function setTeach(on) {
    shown.teachSongs = on;
    sync.edit('teachSongs', on);
    widgets.teachSongs.set(on);
    send({ type: 'teachSongs', on });
    resets.refresh();
  }
  teachSwitch.addEventListener('change', () => setTeach(teachSwitch.checked));
  // Shown only when the server has the setting; the pads note appears while the pads do not teach song memory.
  widgets.teachSongs = {
    set: (value) => {
      teachSwitch.checked = Boolean(value);
      $('teach-box').hidden = false;
      $('pads-note').hidden = value !== false;
    },
  };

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

  // The same switch lives in Setup, Device and under the preview on Use; every copy follows the server.
  const outputs = [$('output-switch'), $('output-switch-use'), $('output-switch-common')];
  for (const output of outputs) {
    output.addEventListener('change', () => {
      sync.edit('output', output.checked);
      for (const other of outputs) other.checked = output.checked;
      send({ type: 'output', on: output.checked });
    });
  }
  const ledType = segmented($('led-type'), {
    name: 'ledType',
    label: 'LED type in the preview',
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
    limitNow = milliamps;
    sync.edit('powerLimit', milliamps);
    send({ type: 'powerLimit', milliamps });
    paintPower(powerView({ ...power, limit: milliamps }));
  });
  const phoneSwitch = $('phone-switch');
  phoneSwitch.addEventListener('change', () => {
    sync.edit('phone', phoneSwitch.checked);
    send({ type: 'phone', on: phoneSwitch.checked });
  });

  const phonePinSwitch = $('phone-pin-switch');
  phonePinSwitch.addEventListener('change', () => {
    sync.edit('phonePin', phonePinSwitch.checked);
    send({ type: 'phonePin', on: phonePinSwitch.checked });
  });
  let qrDrawn = '';

  const delaySwitch = $('delay-switch');
  const delayInput = $('delay-seconds');
  const delaySender = new BatchSender(() => send({ type: 'delay', on: delayOn, seconds: delaySeconds }));
  function paintDelaySeconds(seconds) {
    delayInput.value = seconds;
    delayInput.style.setProperty('--fill', `${((seconds - DELAY_RANGE.min) / (DELAY_RANGE.max - DELAY_RANGE.min)) * 100}%`);
    setText($('o-delay-seconds'), `${seconds.toFixed(1)} s`);
  }
  // The Live / Delayed pill under the preview does the same as the Setup switch; each repaints the other.
  const delayPill = segmented($('delay-pill'), {
    name: 'delayPill',
    label: 'Sound timing',
    options: [{ value: 'live', label: 'Live' }, { value: 'delayed', label: 'Delayed' }],
    onChange: (value) => setDelayOn(value === 'delayed'),
  });
  function setDelayOn(on) {
    delayOn = on;
    delaySwitch.checked = on;
    delayPill.set(on ? 'delayed' : 'live');
    sync.edit('delayOn', delayOn);
    delaySender.push({ on: delayOn });
  }
  function paintDelayIndicator(delay) {
    const view = delayIndicator(delay);
    const ind = $('delay-ind');
    ind.hidden = isPhone || !view;
    if (!view) return;
    $('delay-dot').dataset.level = view.level;
    setText($('delay-ind-text'), view.text);
    ind.title = view.title;
    ind.setAttribute('aria-label', view.level === 'error' ? `${view.text}: ${view.title}` : view.text);
  }
  delaySwitch.addEventListener('change', () => {
    setDelayOn(delaySwitch.checked);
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
    $('delay-pill').hidden = box.hidden;
    paintDelayIndicator(delay);
    if (box.hidden) return;
    const merged = sync.merge({ delayOn: Boolean(delay.on), delaySeconds: Number(delay.seconds) || DELAY_RANGE.fallback });
    if (merged.delayOn !== undefined) {
      delayOn = merged.delayOn;
      delaySwitch.checked = delayOn;
      delayPill.set(delayOn ? 'delayed' : 'live');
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

  // AirPlay receiver card: PC only, and only when this server has the module.
  const airplaySwitch = $('airplay-switch');
  airplaySwitch.addEventListener('change', () => {
    sync.edit('airplayOn', airplaySwitch.checked);
    send({ type: 'airplay', on: airplaySwitch.checked });
  });
  function applyAirplay(info) {
    const box = $('airplay-box');
    box.hidden = isPhone || !info || typeof info !== 'object';
    if (box.hidden) return;
    const { airplayOn: on } = sync.merge({ airplayOn: Boolean(info.on) });
    if (on !== undefined) airplaySwitch.checked = on;
    const problem = info.status === 'missing' ? '' : info.problem ? String(info.problem) : '';
    setText($('airplay-problem'), problem);
    $('airplay-problem').hidden = !problem;
    setText($('airplay-state'), airplayText(info));
  }

  // Reset buttons: one per setting, and a "Reset all" per section. Defaults come from hello (or a built-in copy).
  const afterReset = () => {
    paintWarning();
    paintPattern();
  };
  const showEntry = (key, name) => ({
    id: key,
    name,
    host: $(`rh-${key}`),
    differs: () => shown[key] !== undefined && !sameValue(shown[key], defaults[key]),
    reset: () => {
      setAndEdit(key, defaults[key]);
      afterReset();
    },
  });
  resets.add({
    id: 'system',
    name: 'system',
    host: $('rh-system'),
    differs: () => systemChoice !== 'auto',
    reset: () => {
      systemChoice = 'auto';
      systems.set('auto');
      sync.edit('system', 'auto');
      send({ type: 'system', id: 'auto' });
    },
  });
  for (const [key, name] of [['theme', 'theme'], ['brightness', 'brightness'], ['energy', 'energy'], ['strobeMode', 'strobe mode'], ['autoStrobe', 'auto strobe'],
    ['effect', 'effect'], ['strobePower', 'strobe power'], ['strobePattern', 'strobe pattern'], ['strobeShape', 'strobe shape'], ['strobeSteps', 'my strobe pattern']]) {
    resets.add(showEntry(key, name));
  }
  resets.add({
    id: 'teachSongs',
    name: 'pads teach song memory',
    host: $('rh-teachSongs'),
    differs: () => shown.teachSongs !== undefined && shown.teachSongs !== defaults.teachSongs,
    reset: () => setTeach(defaults.teachSongs),
  });
  resets.add({
    id: 'powerLimit',
    name: 'power limit',
    host: $('rh-powerLimit'),
    differs: () => (defaults.powerLimit > 0 ? limitNow !== defaults.powerLimit : limitNow > 0 && limitNow < Number(powerInput.max)),
    reset: () => {
      limitNow = defaults.powerLimit;
      sync.edit('powerLimit', limitNow);
      send({ type: 'powerLimit', milliamps: limitNow });
      paintPower(powerView({ ...power, limit: limitNow }));
    },
  });
  resets.add({
    id: 'genreLookup',
    name: 'genre lookup',
    host: $('rh-genreLookup'),
    differs: () => !genreSwitch.checked,
    reset: () => {
      genreSwitch.checked = true;
      sync.edit('genreLookup', true);
      send({ type: 'genreLookup', on: true });
    },
  });
  resets.add({
    id: 'delayOn',
    name: 'delayed mode',
    host: $('rh-delayOn'),
    differs: () => delayOn !== defaults.delayOn,
    reset: () => {
      setDelayOn(defaults.delayOn);
    },
  });
  resets.add({
    id: 'delaySeconds',
    name: 'delay',
    host: $('rh-delaySeconds'),
    differs: () => !sameValue(delaySeconds, defaults.delaySeconds),
    reset: () => {
      delaySeconds = defaults.delaySeconds;
      sync.edit('delaySeconds', delaySeconds);
      paintDelaySeconds(delaySeconds);
      delaySender.push({ seconds: delaySeconds });
    },
  });
  for (const [host, name, ids] of [
    ['sec-system', 'System', ['system']],
    ['sec-theme', 'Light theme', ['theme']],
    ['sec-levels', 'Levels', ['brightness', 'energy']],
    ['sec-strobe', 'Strobe', ['strobeMode', 'autoStrobe']],
    ['sec-effect', 'Effect', ['effect']],
    ['sec-strobe-setup', 'Strobe pattern', ['strobePower', 'strobePattern', 'strobeShape', 'strobeSteps']],
    ['sec-power', 'Power limit', ['powerLimit']],
    ['sec-genre', 'Genre lookup', ['genreLookup']],
    ['teach-box', 'Song memory', ['teachSongs']],
    ['delay-box', 'Delayed mode', ['delayOn', 'delaySeconds']],
  ]) resets.addSection({ name, host: $(host), ids });

  function applySettings(settings) {
    const { systemSliders, ...plain } = settings;
    cards.setValues(systemSliders);
    const accepted = sync.merge(plain);
    Object.assign(shown, accepted);
    for (const [key, value] of Object.entries(accepted)) widgets[key]?.set(value);
    paintWarning();
    paintLooks();
    paintPattern();
    resets.refresh();
  }

  function applyPhone(phone) {
    if (!phone) return;
    const { on } = sync.merge({ phone: Boolean(phone.on) });
    if (on !== undefined) phoneSwitch.checked = on;
    const info = $('phone-info');
    info.hidden = !(phone.on && phone.url);
    setText($('phone-url'), phone.url ?? '');
    const pinRequired = Boolean(phone.pinRequired);
    const pinNow = sync.merge({ phonePin: pinRequired }).phonePin;
    if (pinNow !== undefined) phonePinSwitch.checked = pinNow;
    $('phone-qr-box').hidden = pinRequired || !phone.link;
    $('phone-pin-box').hidden = !pinRequired;
    setText($('phone-pin'), phone.pin ?? '');
    if (!pinRequired && phone.link && phone.link !== qrDrawn) {
      qrDrawn = phone.link;
      drawQr($('phone-qr'), phone.link, 5);
    }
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
      defaults = showDefaults(message.defaults);
      cards.setSystems({ systems: message.systems, auto: message.auto });
      genreSwitch.disabled = isPhone;
      $('pc-only').hidden = isPhone;
      $('sec-demo').hidden = isPhone;
      if (isPhone) {
        $('delay-box').hidden = true;
        $('delay-pill').hidden = true;
        $('delay-ind').hidden = true;
      }
      applySettings(message.settings ?? {});
      cards.setValues(message.systemSliders);
      if (typeof message.teachSongs === 'boolean') {
        shown.teachSongs = message.teachSongs;
        widgets.teachSongs.set(message.teachSongs);
        resets.refresh();
      }
      applyPhone(message.phone);
      applyAirplay(message.airplay);
    },
    applySettings,
    applySliders: (systemSliders) => cards.setValues(systemSliders),
    applyState(state) {
      bpm = Number(state.bpm) || 0;
      paintStep(state.beat);
      paintFlash();
      applyDelay(state.delay);
      applyAirplay(state.airplay);
      if (state.wled) {
        const { output: on } = sync.merge({ output: Boolean(state.wled.output) });
        if (on !== undefined) for (const output of outputs) output.checked = on;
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
        if (limit !== undefined) {
          limitNow = Number(limit) || 0;
          paintPower(powerView(state.power));
        }
      }
      applyPhone(state.phone);
      resets.refresh();
    },
    resets,
  };
}
