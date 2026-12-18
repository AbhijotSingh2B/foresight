import { DrumsSystem } from './system.js';

// drums: one config file. See ../_template/config.js for what each field means.
export default {
  id: 'drums',
  name: 'Drums',
  description: 'Dim colour between hits; kicks light the ends, snares the centre. Suits dhol, bhangra and hip-hop.',
  kind: 'dependent',
  patterns: true,
  sliders: [
    { id: 'lookBars', label: 'Look change', min: 4, max: 32, step: 1, default: 16, hint: 'Bars before the look changes on its own. Lower changes more often.' },
    { id: 'sparks', label: 'Hat sparks', min: 0, max: 0.2, step: 0.01, default: 0.09, hint: 'Share of the strip that hat sparks may light. 0 turns them off.' },
  ],
  create: (options) => new DrumsSystem(options),
};
