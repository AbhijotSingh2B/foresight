import { $, setText } from '../../core/dom.js';
import { delayText } from '../../core/status.js';
import { sameValue } from '../../core/resets.js';
import { BatchSender } from '../../core/sync.js';
import { sliderPainter } from '../../ui/slider.js';
import { serverSwitch } from '../../ui/switch.js';

const RANGE = { min: 0.5, max: 3, fallback: 1.5 };

/** Delayed mode: holds the sound back so the lights can look ahead. Only where the server offers it, never on a phone. */
export function createDelay({ settings, send, isPhone }) {
  const { sync, resets } = settings;
  const input = $('delay-seconds');
  const paint = sliderPainter(input, $('o-delay-seconds'), (seconds) => `${seconds.toFixed(1)} s`);
  let seconds = RANGE.fallback;
  const sender = new BatchSender(() => send({ type: 'delay', on: toggle.on, seconds }));
  const toggle = serverSwitch($('delay-switch'), { sync, send: (on) => sender.push({ on }) });

  function setSeconds(value) {
    seconds = value;
    sync.edit('delaySeconds', seconds);
    paint(seconds);
    sender.push({ seconds });
  }
  input.addEventListener('input', () => setSeconds(Math.round(Number(input.value) * 10) / 10));

  resets.add({ id: 'delayOn', name: 'delayed mode', host: $('rh-delayOn'), differs: () => toggle.on !== settings.defaults.delayOn, reset: () => toggle.set(settings.defaults.delayOn) });
  resets.add({ id: 'delaySeconds', name: 'delay', host: $('rh-delaySeconds'), differs: () => !sameValue(seconds, settings.defaults.delaySeconds), reset: () => setSeconds(settings.defaults.delaySeconds) });

  return {
    state({ delay }) {
      $('delay-box').hidden = isPhone() || !delay || typeof delay !== 'object';
      if ($('delay-box').hidden) return;
      toggle.follow(delay.on);
      const accepted = sync.merge({ delaySeconds: Number(delay.seconds) || RANGE.fallback });
      if (accepted.delaySeconds !== undefined) paint((seconds = Math.min(RANGE.max, Math.max(RANGE.min, accepted.delaySeconds))));
      const problem = delay.problem ? String(delay.problem) : '';
      setText($('delay-problem'), problem);
      $('delay-problem').hidden = !problem;
      setText($('delay-state'), delayText(delay));
    },
  };
}
