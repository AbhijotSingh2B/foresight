import assert from 'node:assert/strict';
import test from 'node:test';
import { ConcertShow } from '../index.js';
import { FPS, fakeMusic } from './helpers.js';

const SETTINGS = { theme: 'sunset', brightness: 0.6, energy: 0.8, strobeMode: 'soft', strobePower: 1, autoStrobe: true, effect: 'auto' };

function groove(seconds, sliders, moment = 'groove') {
  const show = new ConcertShow({ count: 30, settings: SETTINGS, sliders });
  const names = [];
  for (let f = 0; f < seconds * FPS; f++) names.push(show.render(f / FPS, fakeMusic({ moment })).effect);
  return names;
}

function longestRun(names, name) {
  let best = 0;
  let run = 0;
  for (const n of names) {
    run = n === name ? run + 1 : 0;
    best = Math.max(best, run);
  }
  return best / FPS;
}

test('hold in a long groove is capped, and comes back after the other effect', () => {
  const names = groove(120, {});
  assert.ok(longestRun(names, 'hold') < 9, `hold ran ${longestRun(names, 'hold')} s`);
  const share = names.filter((n) => n === 'hold').length / names.length;
  assert.ok(share < 0.5 && share > 0.1, `share ${share}`);
  assert.ok(names.filter((n) => n !== 'hold').every((n) => ['pulse', 'chase', 'wave', 'sparkle'].includes(n)), 'other effects are existing ones');
});

test('with a very high hold limit it is the old always-hold groove', () => {
  const names = groove(60, { holdCap: 1e9 });
  assert.ok(names.every((n) => n === 'hold'));
});

test('calm music may rest on hold', () => {
  assert.ok(groove(60, {}, 'calm').every((n) => n === 'hold'));
});
