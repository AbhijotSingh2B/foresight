import { $, make, setText } from '../../core/dom.js';
import { editorHint, patternSteps } from '../../core/format.js';
import { segmented } from '../../ui/segmented.js';
import { sliderPainter } from '../../ui/slider.js';

const STEPS = 16;

/** The strobe's power, rhythm, shape and the owner's own one-bar pattern. */
export function createStrobe({ settings, isLive }) {
  const { values } = settings;
  let patterns = [];
  const minis = new Map();

  const power = $('s-strobePower');
  const paintPower = sliderPainter(power, $('o-strobePower'), (value) => `${Math.round(value * 100)}%`);
  power.addEventListener('input', () => {
    paintPower(Number(power.value));
    settings.edit('strobePower', Number(power.value));
  });
  settings.bind('strobePower', paintPower);

  const shape = segmented($('strobe-shapes'), { name: 'strobeShape', label: 'Strobe shape', options: [], onChange: (value) => settings.edit('strobeShape', value) });
  settings.bind('strobeShape', shape.set);
  const pattern = segmented($('strobe-patterns'), {
    name: 'strobePattern',
    label: 'Strobe pattern',
    options: [],
    onChange: (value) => settings.edit('strobePattern', value),
    render(face, option) {
      const mini = make('span', 'mini');
      mini.setAttribute('aria-hidden', 'true');
      const cells = Array.from({ length: STEPS }, () => make('i'));
      mini.append(...cells);
      minis.set(option.value, cells);
      face.append(make('span', '', option.label), mini);
      paintMini(option.value);
    },
  });
  settings.bind('strobePattern', pattern.set);

  const stepsOf = (id) => patternSteps(id, patterns, values.strobeSteps);
  function paintMini(id) {
    const steps = stepsOf(id) ?? '';
    minis.get(id)?.forEach((cell, i) => cell.classList.toggle('on', steps[i] === 'x'));
  }

  /** Pressing a step starts from the pattern in use and makes it "mine". */
  function toggleStep(i) {
    const steps = (stepsOf(values.strobePattern) ?? values.strobeSteps ?? '.'.repeat(STEPS)).split('');
    steps[i] = steps[i] === 'x' ? '.' : 'x';
    settings.set('strobePattern', 'custom');
    settings.set('strobeSteps', steps.join(''));
  }
  const buttons = [];
  for (let beat = 0; beat < STEPS / 4; beat++) {
    const group = make('div', 'beat');
    group.setAttribute('role', 'group');
    group.setAttribute('aria-label', `Beat ${beat + 1}`);
    for (let step = 0; step < 4; step++) {
      const i = beat * 4 + step;
      const button = make('button', 'step');
      button.type = 'button';
      button.setAttribute('aria-label', `Beat ${beat + 1}, step ${step + 1}`);
      button.setAttribute('aria-pressed', 'false');
      button.addEventListener('click', () => toggleStep(i));
      buttons.push(button);
      group.append(button);
    }
    $('steps').append(group);
  }

  settings.onChange(() => {
    const steps = stepsOf(values.strobePattern);
    const shown = steps ?? values.strobeSteps ?? '';
    buttons.forEach((button, i) => button.setAttribute('aria-pressed', String(shown[i] === 'x')));
    setText($('editor-hint'), editorHint(values.strobePattern, steps));
    paintMini('custom');
  });
  for (const [key, name] of [['strobePower', 'strobe power'], ['strobePattern', 'strobe pattern'], ['strobeShape', 'strobe shape'], ['strobeSteps', 'my strobe pattern']]) {
    settings.resettable(key, name, $(`rh-${key}`));
  }
  settings.resets.addSection({ name: 'Strobe pattern', host: $('strobe-body'), ids: ['strobePower', 'strobePattern', 'strobeShape', 'strobeSteps'] });

  let current = -1;
  return {
    hello(message) {
      patterns = (message.strobePatterns ?? []).filter((item) => item?.id);
      minis.clear();
      pattern.setOptions(patterns.map(({ id, name }) => ({ value: id, label: name ?? id })));
      shape.setOptions((message.strobeShapes ?? []).filter((item) => item?.id).map(({ id, name }) => ({ value: id, label: name ?? id })));
    },
    state(state) {
      $('pattern-legacy').hidden = state.system?.active !== 'legacy';
      const at = isLive() && typeof state.beat === 'number' && Number(state.bpm) ? Math.floor(state.beat * 4) % STEPS : -1;
      if (at === current) return;
      current = at;
      buttons.forEach((button, i) => button.setAttribute('data-cur', String(i === at)));
    },
  };
}
