import { LegacyShow } from './show.js';

export default {
  id: 'legacy',
  name: 'Legacy',
  description: 'The busy show from 16 December 2026, with its own strobe. Suits pop, disco and funk.',
  patterns: false,
  create: (options) => new LegacyShow(options),
};
