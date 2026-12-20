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
    { id: 'holdCap', label: 'Hold limit', min: 4, max: 60, step: 1, default: 6, hint: 'Seconds the plain held look may last in a groove before another effect takes over for a while. Higher means more hold.' },
    { id: 'buildVariety', label: 'Build-up looks', min: 0, max: 1, step: 1, default: 1, hint: '1 gives each build-up one of seven looks that grow with the build. 0 keeps the old centre fill.' },
  ],
  create: (options) => new ConcertShow(options),
};
