import { ClubSystem } from './system.js';

// club: one config file. See ../_template/config.js for what each field means.
export default {
  id: 'club',
  name: 'Club',
  description: 'A beam across the strip once a bar, with halves flashing in drops. Suits house and EDM.',
  kind: 'dependent',
  patterns: true,
  sliders: [
    { id: 'strobeShare', label: 'Strobe density', min: 0.4, max: 0.9, step: 0.01, default: 0.9, hint: 'How much of the flash limit build-up strobing may use. Lower means sparser flashes.' },
    { id: 'beam', label: 'Beam width', min: 0.5, max: 1.6, step: 0.05, default: 1, hint: 'Width of the sweeping beam. 1 is the normal width.' },
  ],
  create: (options) => new ClubSystem(options),
};
