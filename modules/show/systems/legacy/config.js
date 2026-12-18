import { LegacyShow } from './show.js';

// legacy: one config file. See ../_template/config.js for what each field means.
export default {
  id: 'legacy',
  name: 'Legacy',
  description: 'The busy show from 16 December 2026, with its own strobe. Suits pop, disco and funk.',
  kind: 'independent',
  patterns: false,
  sliders: [
    { id: 'burstLength', label: 'Burst length', min: 0.4, max: 2, step: 0.05, default: 0.9, hint: 'Seconds the Burst pad ring takes to spread.' },
    { id: 'accentGap', label: 'Accent spacing', min: 0.5, max: 3, step: 0.05, default: 1, hint: 'Spacing between white accents on hits. Higher means fewer.' },
  ],
  create: (options) => new LegacyShow(options),
};
