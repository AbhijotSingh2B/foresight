// Slider helpers shared by every system config. Browser-safe.

// { id: default } for a config's sliders.
export function sliderDefaults(config) {
  return Object.fromEntries((config?.sliders ?? []).map(({ id, default: value }) => [id, value]));
}

// Values for every slider of `config`: unknown ids dropped, bad values replaced by the default (or the
// value in `base`), good ones clamped to [min, max].
export function cleanSliders(config, values, base = sliderDefaults(config)) {
  const given = values && typeof values === 'object' ? values : {};
  const out = {};
  for (const { id, min, max, default: fallback } of config?.sliders ?? []) {
    const raw = Object.hasOwn(given, id) ? given[id] : undefined;
    out[id] = typeof raw === 'number' && Number.isFinite(raw) ? Math.min(max, Math.max(min, raw)) : base[id] ?? fallback;
  }
  return out;
}
