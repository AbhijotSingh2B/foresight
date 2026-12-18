import { slow } from './slow.js';
import { EFFECTS, SYSTEM_IDS } from '../index.js';
import { runMatrix } from './helpers.js';

// Every system x effect at 30 LEDs, with strobes, pads and a resize to 500 LEDs at frame 200 (so every combination also renders at 500).
slow('30 LEDs work with every system and effect, strobes, pads and resizing', () => {
  runMatrix(30, SYSTEM_IDS.flatMap((name) => [{ id: 'auto' }, ...EFFECTS].map((effect) => [name, effect])));
});
