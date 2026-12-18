import club from './club/config.js';
import concert from './concert/config.js';
import drums from './drums/config.js';
import flow from './flow/config.js';
import legacy from './legacy/config.js';

// Each entry is a system's config.js: { id, name, description, kind, patterns, sliders, create(options) }.
// `kind` is 'dependent' (built on BaseSystem and the shared effects, strobe and themes) or 'independent' (its own engine).
// `patterns` says whether the system plays the shared strobe patterns (Legacy keeps its own strobe).
// A config with `look` and no `create` is run by ConfigSystem (see config-system.js and _template/config.js).
export const SYSTEMS = [concert, legacy, drums, club, flow].map(withCreate);
export const SYSTEM_IDS = SYSTEMS.map(({ id }) => id);
export const DEFAULT_SYSTEM = 'concert';
export { BaseSystem } from './base.js';
import { ConfigSystem } from './config-system.js';
export { ConfigSystem };
export { cleanSliders, sliderDefaults } from './sliders.js';

function withCreate(config) {
  if (typeof config.create === 'function') return config;
  return { ...config, create: (options) => new ConfigSystem(config, options) };
}
