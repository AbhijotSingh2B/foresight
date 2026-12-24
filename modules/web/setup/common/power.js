import { $, setText } from '../../core/dom.js';
import { powerView } from '../../core/format.js';

/** The most current the strip may draw; the end of the slider means the ESP32's own limit. */
export function createPower({ settings, send }) {
  const { sync, resets } = settings;
  const input = $('power-limit');
  let power = null;
  let limit = 0;

  function paint() {
    const { max, value, label, hint } = powerView({ ...power, limit });
    const min = Math.min(200, max);
    input.min = min;
    input.max = max;
    input.value = value;
    input.style.setProperty('--fill', `${max > min ? ((value - min) / (max - min)) * 100 : 100}%`);
    setText($('o-power-limit'), label);
    setText($('power-hint'), hint);
  }
  function set(milliamps) {
    limit = milliamps;
    sync.edit('powerLimit', milliamps);
    send({ type: 'powerLimit', milliamps });
    paint();
  }
  input.addEventListener('input', () => {
    const value = Number(input.value);
    set(value >= Number(input.max) ? 0 : value);
  });
  resets.add({
    id: 'powerLimit',
    name: 'power limit',
    host: $('rh-powerLimit'),
    differs: () => {
      const normal = settings.defaults.powerLimit;
      return normal > 0 ? limit !== normal : limit > 0 && limit < Number(input.max);
    },
    reset: () => set(settings.defaults.powerLimit),
  });

  return {
    state(state) {
      if (!state.power) return;
      power = state.power;
      const accepted = sync.merge({ powerLimit: power.limit });
      if (accepted.powerLimit === undefined) return;
      limit = Number(accepted.powerLimit) || 0;
      paint();
    },
  };
}
