// Copy this folder to modules/show/systems/<your-id>/ and edit. Then add one import and one entry to ../index.js.
// This folder is not listed, so nothing here runs.
//
// A DEPENDENT system uses the shared pieces (effects, strobe patterns, flash limiter, themes).
// Easiest: config only, no code. Fill in `look` and leave `create` out.
// Need more control? Write a class extending BaseSystem (see flow/system.js) and give `create` instead.
// An INDEPENDENT system has its own engine (see legacy/): `kind: 'independent'` and its own `create`.
export default {
  id: 'template',                 // Short, lower case, unique. Also the folder name.
  name: 'Template',               // Shown on the page.
  description: 'One line on what it looks like and which songs suit it.',
  kind: 'dependent',              // 'dependent' or 'independent'.
  patterns: true,                 // Plays the shared strobe patterns? (false if the system has its own strobe)

  // Sliders on the Setup page. The value reaches the code as options.sliders.<id> (BaseSystem: this.slider(id, fallback)).
  // At `default` the system must behave exactly as without sliders.
  sliders: [
    { id: 'lift', label: 'Lift', min: 0, max: 1, step: 0.05, default: 0.5, hint: 'What it does, in plain words.' },
  ],

  // Config-only look: effect ids from modules/show/effects.js (glow, flow, pulse, chase, sparkle, wave, build, rush).
  // One effect per song part, in turn. strobe.hits: flash part of the strip on kicks, snares and hits (limited).
  look: { effects: ['pulse', 'wave'], strobe: { hits: true } },

  // create(options) { return new MySystem(options); },   // Instead of `look`, when you need code.
};
