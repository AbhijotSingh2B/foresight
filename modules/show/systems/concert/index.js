import { ConcertShow } from './show.js';

export default {
  id: 'concert',
  name: 'Concert',
  description: 'One colour held low, with rare big hits. Suits rock and songs with big build-ups.',
  patterns: true,
  create: (options) => new ConcertShow(options),
};
