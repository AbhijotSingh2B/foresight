import { FlowSystem } from './system.js';

export default {
  id: 'flow',
  name: 'Flow',
  description: 'Two theme colours drifting into each other, swelling with the music. Suits slow and romantic songs.',
  patterns: true,
  create: (options) => new FlowSystem(options),
};
