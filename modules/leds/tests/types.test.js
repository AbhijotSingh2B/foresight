import test from 'node:test';
import assert from 'node:assert/strict';
import { LED_TYPES, typeFromWled } from '../index.js';

test('WLED type numbers map to LED types', () => {
  assert.equal(typeFromWled(22), LED_TYPES.ws2812b);
  assert.equal(typeFromWled(30), LED_TYPES.sk6812rgbw);
  assert.equal(typeFromWled(31), LED_TYPES.sk6812rgbw);
  assert.equal(typeFromWled(24), LED_TYPES.ws2812b);
  assert.equal(typeFromWled(99999), LED_TYPES.ws2812b);
});

test('types carry channel count and data timing', () => {
  assert.equal(LED_TYPES.sk6812rgbw.channels, 4);
  assert.equal(LED_TYPES.sk6812rgbw.microsPerLed, 40);
  assert.equal(LED_TYPES.ws2812b.channels, 3);
  assert.equal(LED_TYPES.sk6812rgbw.wledType, 30);
  for (const [id, type] of Object.entries(LED_TYPES)) assert.equal(type.id, id);
});
