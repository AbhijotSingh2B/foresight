import { FlowSystem } from './system.js';

// flow: one config file. See ../_template/config.js for what each field means.
export default {
  id: 'flow',
  name: 'Flow',
  description: 'Small sparkles on a dim, breathing wash of the theme colours. Notes (guitar, piano) sparkle at their pitch, low on the left and high on the right. Suits slow and romantic songs. On a drop or a loud new part it borrows Concert or Club for a while.',
  kind: 'dependent',
  patterns: true,
  sliders: [
    { id: 'sparkle', label: 'Sparkle amount', min: 0, max: 2, step: 0.05, default: 1, hint: 'How many sparkles the treble and hats add when no notes are heard. 0 sparkles only on notes.' },
    { id: 'fade', label: 'Sparkle length', min: 0.4, max: 2.5, step: 0.05, default: 1, hint: 'How long each sparkle takes to fade. Higher is longer.' },
    { id: 'glow', label: 'Background glow', min: 0.3, max: 2, step: 0.05, default: 1, hint: 'How bright the dim wash behind the sparkles is.' },
  ],
  create: (options) => new FlowSystem(options),
};
