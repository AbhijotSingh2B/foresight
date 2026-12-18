import { ConcertShow } from './show.js';

// concert: one config file. See ../_template/config.js for what each field means.
export default {
  id: 'concert',
  name: 'Concert',
  description: 'One colour held low, with rare big hits. Suits rock and songs with big build-ups.',
  kind: 'dependent',
  patterns: true,
  sliders: [
    { id: 'bigHit', label: 'Big hit threshold', min: 0.5, max: 0.95, step: 0.01, default: 0.75, hint: 'How hard a hit must be to throw a big flame. Higher means fewer.' },
    { id: 'accentEvery', label: 'Accent spacing', min: 0.8, max: 3, step: 0.05, default: 1.35, hint: 'Seconds between the accents after a drop. Higher means calmer.' },
  ],
  create: (options) => new ConcertShow(options),
};
