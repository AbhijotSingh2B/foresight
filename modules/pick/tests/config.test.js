import assert from 'node:assert/strict';
import test from 'node:test';
import { AUTO_CONFIG, WEIGHTS } from '../index.js';
import { Picker } from '../picker.js';

test('Auto has an independent config whose slider defaults are the weights', () => {
  assert.equal(AUTO_CONFIG.kind, 'independent');
  assert.ok(AUTO_CONFIG.sliders.length >= 2 && AUTO_CONFIG.sliders.length <= 4);
  const picker = AUTO_CONFIG.create({});
  assert.equal(picker.w.partGap, WEIGHTS.partGap);
  for (const s of AUTO_CONFIG.sliders) assert.ok(s.default >= s.min && s.default <= s.max);
  assert.equal(picker.w.genre, WEIGHTS.genre);
});

test('sliders change one picker, never the shared weights', () => {
  const picker = new Picker({ sliders: { switchGap: 40, junk: 1, margin: 'x' } });
  assert.equal(picker.w.partGap, 40);
  assert.equal(picker.w.margin, WEIGHTS.margin);
  picker.setSliders({ calmFor: 12, genreTrust: 1 });
  assert.equal(picker.w.calmFor, 12);
  assert.equal(picker.w.genre, 1);
  assert.equal(WEIGHTS.partGap, 20);
  assert.equal(WEIGHTS.calmFor, 8);
});
