import { Picker } from './picker.js';

// Auto: the chooser, not a light system, so it is listed apart from SYSTEMS. Same config shape as a system.
// Slider ids map to weights in weights.js through SLIDER_WEIGHTS in picker.js; defaults equal the weights.
export default {
  id: 'auto',
  name: 'Auto',
  description: 'Picks a light system from the song genre tags and how it sounds, and changes at song parts.',
  kind: 'independent',
  patterns: true,
  sliders: [
    { id: 'switchGap', label: 'Switch speed', min: 8, max: 60, step: 1, default: 20, hint: 'Least seconds between changes. Lower switches more often.' },
    { id: 'margin', label: 'Switch bar', min: 0.2, max: 2, step: 0.05, default: 0.7, hint: 'How much better a newcomer must score than the current system. Higher sticks longer.' },
    { id: 'calmFor', label: 'Calm before Flow', min: 4, max: 30, step: 1, default: 8, hint: 'Calm seconds before it moves to Flow. Higher means less Flow.' },
    { id: 'genreTrust', label: 'Genre trust', min: 0, max: 6, step: 0.1, default: 3.5, hint: 'How much genre tags count against how the song sounds. 0 goes by sound alone.' },
  ],
  create: (options) => new Picker(options),
};
