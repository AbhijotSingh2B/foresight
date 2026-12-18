import { ClubSystem } from './system.js';

export default {
  id: 'club',
  name: 'Club',
  description: 'A beam across the strip once a bar, with halves flashing in drops. Suits house and EDM.',
  patterns: true,
  create: (options) => new ClubSystem(options),
};
