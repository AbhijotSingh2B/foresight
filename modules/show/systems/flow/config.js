import { FlowSystem } from './system.js';

// flow: one config file. See ../_template/config.js for what each field means.
export default {
  id: 'flow',
  name: 'Flow',
  description: 'Two theme colours drifting into each other, swelling with the music. Suits slow and romantic songs.',
  kind: 'dependent',
  patterns: true,
  sliders: [
    { id: 'drift', label: 'Drift speed', min: 0.25, max: 2, step: 0.05, default: 1, hint: 'How fast the two colours drift. Lower is slower.' },
    { id: 'swell', label: 'Swell depth', min: 0, max: 2, step: 0.05, default: 1, hint: 'How strongly the light rises and falls with the music. 0 holds steady.' },
  ],
  create: (options) => new FlowSystem(options),
};
