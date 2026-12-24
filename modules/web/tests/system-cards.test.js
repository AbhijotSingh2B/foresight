// The per-system slider cards and the reset buttons, with a small DOM stub.
import test from 'node:test';
import assert from 'node:assert/strict';
import { El } from './dom-stub.js';
import { BatchSender } from '../core/sync.js';

const elements = new Map(['system-cards', 'cards-box'].map((id) => [id, new El()]));
globalThis.document = { getElementById: (id) => elements.get(id), createElement: (tag) => new El(tag) };

const { createSystemCards, cardList, kindLabel } = await import('../setup/lights/system-cards.js');
const { createResets, showDefaults, FALLBACK_DEFAULTS, sameValue } = await import('../core/resets.js');

const HELLO = {
  auto: { name: 'Auto', kind: 'independent', sliders: [{ id: 'switchy', label: 'Switching', min: 0, max: 1, step: 0.05, default: 0.5, hint: 'How often it changes system' }] },
  systems: [
    { id: 'concert', name: 'Concert', description: 'Slow flashes', kind: 'dependent', sliders: [{ id: 'bloom', label: 'Bloom', min: 0, max: 2, step: 0.1, default: 1 }] },
    { id: 'flow', name: 'Flow', kind: 'dependent', sliders: [] },
  ],
};

test('cardList: Auto first, systems without sliders and bad sliders dropped, old server gives none', () => {
  const list = cardList(HELLO);
  assert.deepEqual(list.map((c) => c.id), ['auto', 'concert']);
  assert.equal(kindLabel('independent'), 'Independent');
  assert.equal(kindLabel('dependent'), 'Uses shared settings');
  assert.deepEqual(cardList({}), []);
  assert.deepEqual(cardList({ systems: [{ id: 'x', name: 'X' }, { id: 'y', sliders: [{ id: 'a' }] }] }), []);
});

test('system cards render, send throttled sliders with a final value, reset to defaults', () => {
  const sent = [];
  let asked = [];
  let answer = false;
  const cards = createSystemCards({ send: (m) => sent.push(m), confirm: (q) => { asked.push(q); return answer; }, root: elements.get('system-cards'), box: elements.get('cards-box') });
  cards.setSystems({});
  assert.equal(elements.get('cards-box').hidden, true, 'hidden for an old server');
  cards.setSystems(HELLO);
  assert.equal(elements.get('cards-box').hidden, false);
  const [auto, concert] = elements.get('system-cards').children;
  assert.equal(elements.get('system-cards').children.length, 2);
  assert.equal(auto.children[0].children[1].textContent, 'Independent');
  assert.equal(concert.children[0].children[1].textContent, 'Uses shared settings');

  cards.setValues({ concert: { bloom: 1.5 } });
  const row = concert.children.find((c) => c.className === 'slider');
  const input = row.children[1];
  assert.equal(input.value, 1.5);
  assert.equal(row.children[0].children[1].textContent, '1.5');

  for (const v of [0.2, 0.4, 0.6, 0.8]) { input.value = String(v); input.dispatch('input'); }
  input.dispatch('change');
  const mine = sent.filter((m) => m.system === 'concert');
  assert.ok(mine.length <= 2, `throttled: ${mine.length}`);
  assert.deepEqual(mine.at(-1), { type: 'slider', system: 'concert', id: 'bloom', value: 0.8 });

  const own = row.children[0].children.at(-1);
  assert.equal(own.disabled, false, 'differs from default, so enabled');
  assert.match(own.getAttribute('aria-label'), /^Reset Concert Bloom/);
  sent.length = 0;
  own.dispatch('click');
  assert.deepEqual(sent, [{ type: 'slider', system: 'concert', id: 'bloom', value: 1 }]);
  assert.equal(input.value, 1);
  assert.equal(own.disabled, true, 'at default, so disabled');
  cards.setValues({ concert: { bloom: 1.9 } });
  assert.equal(input.value, 1, 'a stale server value does not undo the reset at once');

  input.value = '0.5';
  input.dispatch('input');
  sent.length = 0;
  const all = concert.children.at(-1);
  all.dispatch('click');
  assert.deepEqual(sent, [], 'declined confirmation sends nothing');
  answer = true;
  all.dispatch('click');
  assert.match(asked.at(-1), /"Concert"/);
  assert.deepEqual(sent.at(-1), { type: 'slider', system: 'concert', id: 'bloom', value: 1 });
});

test('resets: defaults fall back, buttons follow the value, section reset asks first and names the section', () => {
  assert.equal(showDefaults(undefined).brightness, 0.8);
  assert.equal(showDefaults({ show: { brightness: 0.5 } }).brightness, 0.5);
  assert.equal(showDefaults({ show: { brightness: 0.5 } }).theme, FALLBACK_DEFAULTS.theme);
  assert.ok(Object.isFrozen(FALLBACK_DEFAULTS));
  assert.equal(sameValue(0.8, 0.8000000001), true);
  const state = { a: 1, b: 2 };
  const asked = [];
  let ok = false;
  const resets = createResets({ confirm: (q) => { asked.push(q); return ok; } });
  const host = new El();
  const sectionHost = new El();
  for (const id of ['a', 'b']) resets.add({ id, name: `thing ${id}`, host, differs: () => state[id] !== 0, reset: () => { state[id] = 0; } });
  resets.addSection({ name: 'Things', host: sectionHost, ids: ['a', 'b'] });
  const [ra, rb] = host.children;
  assert.equal(ra.getAttribute('aria-label'), 'Reset thing a');
  assert.equal(ra.disabled, false);
  ra.dispatch('click');
  assert.equal(state.a, 0);
  assert.equal(ra.disabled, true);
  const all = sectionHost.children[0];
  all.dispatch('click');
  assert.equal(state.b, 2, 'declined');
  assert.match(asked[0], /"Things"/);
  ok = true;
  all.dispatch('click');
  assert.equal(state.b, 0);
  assert.equal(rb.disabled, true);
  assert.equal(all.disabled, true);
});

test('BatchSender is the throttle used by slider cards', () => {
  assert.equal(typeof new BatchSender(() => {}).flush, 'function');
});
