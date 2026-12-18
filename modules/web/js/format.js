export function same(a, b) {
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) < 0.011;
  return a === b;
}

export function prettyName(id) {
  const text = String(id).replace(/[-_]+/g, ' ').trim();
  return text ? text[0].toUpperCase() + text.slice(1) : '';
}

/** The line under the System switch, and what its button offers. */
export function systemView({ active, by, reason, canRemember }, systems) {
  const name = systems.find(({ id }) => id === active)?.name ?? prettyName(active);
  if (by === 'you') return { text: 'Auto is off for this song.', button: canRemember ? 'Remember for this song' : '' };
  if (by === 'remembered') return { text: `${name} is remembered for this song.`, button: 'Forget' };
  return { text: `Auto chose ${name}: ${reason}`, button: '' };
}

export function lookActive(look, settings) {
  const entries = Object.entries(look.settings ?? {});
  return entries.length > 0 && entries.every(([key, value]) => same(settings[key], value));
}

export function effectOptions(effects) {
  const list = (effects ?? []).map((item) =>
    typeof item === 'string' ? { value: item, label: prettyName(item) } : { value: item.id, label: item.name ?? prettyName(item.id) },
  );
  if (!list.some((item) => item.value === 'auto')) list.unshift({ value: 'auto', label: 'Auto' });
  return list;
}

export function wsUrl(location) {
  return `${location.protocol === 'https:' ? 'wss:' : 'ws:'}//${location.host}/live`;
}

export function reconnectDelay(attempt) {
  return Math.min(3000, 400 * 1.6 ** attempt);
}

// The slider runs up to the ESP32's own limit, and its top end means "use that".
export function powerView(power, fallbackMax = 5000) {
  const device = Number(power?.device) || 0;
  const max = device || fallbackMax;
  const limit = Number(power?.limit) || 0;
  const own = limit === 0 || limit >= max;
  const hint = device
    ? `The ESP32's own limit is ${formatAmps(device)}. To go higher, raise it in WLED to suit your power supply.`
    : 'The ESP32 has no limit set. Keep this below what your power supply can give.';
  return { max, value: own ? max : limit, label: own ? (device ? `${formatAmps(max)} (ESP32's own)` : 'No limit') : formatAmps(limit), hint };
}

export function formatAmps(milliamps) {
  return Number.isFinite(milliamps) ? `${(milliamps / 1000).toFixed(2)} A` : '--';
}

const STROBE_LIMITS = { off: 0, soft: 4, full: 10 };

/** One line under the strobe controls: how often the pattern flashes at this tempo. `steps` is null when the pattern follows the song. */
export function flashText(mode, steps, bpm) {
  const limit = STROBE_LIMITS[mode];
  if (limit === undefined) return '';
  if (limit === 0) return 'Strobe is off, only soft white swells';
  if (!steps || !(Number(bpm) > 0)) return `Flashes follow the song, ${limit} a second at most`;
  const raw = (steps.split('').filter((ch) => ch === 'x').length * Number(bpm)) / 240;
  const rate = Math.max(1, Math.min(Math.round(raw), limit));
  return `About ${rate} ${rate === 1 ? 'flash' : 'flashes'} a second${raw > limit + 0.4 ? ', some left out' : ''}`;
}

/** The 16 steps a strobe pattern plays, or null when it follows the song. */
export function patternSteps(id, patterns, custom) {
  if (id === 'custom') return custom ?? null;
  const pattern = (patterns ?? []).find((item) => item.id === id);
  if (pattern?.steps) return pattern.steps;
  return id === 'fast' ? 'x'.repeat(16) : null;
}

export function editorHint(id, steps) {
  if (id === 'custom') return 'My pattern. Press a step to turn it on or off.';
  return steps ? 'Press a step to copy this pattern into My pattern.' : 'This pattern follows the song. Press a step to start My pattern.';
}
