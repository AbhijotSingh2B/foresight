import { DrumsSystem } from './system.js';

export default {
  id: 'drums',
  name: 'Drums',
  description: 'Dim colour between hits; kicks light the ends, snares the centre. Suits dhol, bhangra and hip-hop.',
  patterns: true,
  create: (options) => new DrumsSystem(options),
};
