import assert from 'node:assert/strict';
import test from 'node:test';
import { AutoTheme, PART_THEMES, TIMING, chooseBase, partOf, themeForPart } from '../auto-theme.js';
import { Show, THEMES } from '../index.js';
import { FPS, fakeMusic } from './helpers.js';

const tag = (name, count = 10) => ({ name, count });
const ids = new Set(THEMES.map((theme) => theme.id));

test('tags, system and mood choose a theme', () => {
  assert.ok(['sunset', 'candy'].includes(chooseBase({ tags: [tag('R&B')], key: 'a' }).id));
  assert.ok(['neon', 'ocean'].includes(chooseBase({ tags: [tag('house')], key: 'b' }).id));
  assert.ok(['aurora', 'ocean'].includes(chooseBase({ tags: [tag('deep house')], key: 'c' }).id));
  assert.equal(chooseBase({ tags: [tag('punjabi hip hop')], key: 'd' }).id, 'fire');
  assert.equal(chooseBase({ tags: [tag('bhangra')], key: 'd' }).id, 'fire');
  assert.ok(['fire', 'ice'].includes(chooseBase({ tags: [tag('rock')], key: 'e' }).id));
  assert.ok(['forest', 'aurora'].includes(chooseBase({ tags: [tag('ambient')], key: 'f' }).id));
  // no tags: the system, or a soft mood
  assert.ok(['neon', 'ocean'].includes(chooseBase({ system: 'club', key: 'g' }).id));
  assert.ok(['forest', 'aurora'].includes(chooseBase({ system: 'club', moment: 'calm', key: 'g' }).id));
  // a slow R&B song goes soft and says so
  const slow = chooseBase({ tags: [tag('r&b')], moment: 'calm', key: 'h' });
  assert.match(slow.why, /R&B, soft/);
  assert.ok(ids.has(slow.id));
  // the same song always gets the same theme; the next song avoids the last one
  assert.equal(chooseBase({ tags: [tag('house')], key: 'x' }).id, chooseBase({ tags: [tag('house')], key: 'x' }).id);
  const first = chooseBase({ tags: [tag('house')], key: 'x' }).id;
  assert.notEqual(chooseBase({ tags: [tag('house')], key: 'x', avoid: first }).id, first);
});

test('every theme in the part table exists', () => {
  for (const [base, parts] of Object.entries(PART_THEMES)) {
    assert.ok(ids.has(base));
    for (const id of Object.values(parts)) assert.ok(ids.has(id) && id !== 'auto', `${base} ${id}`);
  }
  assert.equal(partOf('calm', false), 'calm');
  assert.equal(partOf('calm', true), 'breakdown');
  assert.equal(themeForPart('neon', 'breakdown'), 'neon');
  assert.equal(themeForPart('neon', 'chorus'), 'neon');
});

// Drives an AutoTheme through a list of [seconds, moment] and returns every change with its time.
function play(steps, { tags = [tag('house')], key = 'song', system = 'club' } = {}) {
  const auto = new AutoTheme();
  const changes = [];
  let t = 0;
  for (const [seconds, moment] of steps) {
    for (let end = t + seconds; t < end; t += 0.25) {
      const change = auto.update({ time: t, key, tags, system, moment });
      if (change) changes.push({ t, ...change });
    }
  }
  return { changes, auto };
}

test('a theme is picked at song start, with a 2 s fade and a reason', () => {
  const { changes } = play([[5, 'groove']]);
  assert.equal(changes.length, 1);
  assert.equal(changes[0].t, 0);
  assert.equal(changes[0].fade, TIMING.fade);
  assert.match(changes[0].reason, /^Theme \w+, Auto: house$/);
});

test('parts change the theme within the family, never faster than every 20 s', () => {
  const { changes, auto } = play([[30, 'groove'], [30, 'build'], [20, 'drop'], [40, 'calm'], [30, 'groove']]);
  const base = auto.base;
  assert.ok(changes.length >= 4, JSON.stringify(changes));
  for (let i = 1; i < changes.length; i++) {
    const gap = changes[i].t - changes[i - 1].t;
    assert.ok(gap >= (changes[i].part === 'drop' ? TIMING.dropGap : TIMING.minGap), `gap ${gap}`);
  }
  const build = changes.find((c) => c.part === 'build');
  assert.equal(build.id, PART_THEMES[base].build);
  assert.match(build.reason, /Auto: build$/);
  const drop = changes.find((c) => c.part === 'drop');
  assert.equal(drop.fade, TIMING.dropFade);
  assert.equal(drop.t - 60, 0); // lands on the drop, the moment it begins
  assert.equal(changes.find((c) => c.part === 'breakdown').id, base);
  assert.equal(changes.at(-1).id, base);
});

test('parts shorter than 8 s do not change the theme', () => {
  const { changes } = play([[30, 'groove'], [6, 'build'], [30, 'groove']]);
  assert.equal(changes.length, 1);
});

test('a calm opening is cooler, and silence changes nothing', () => {
  const { changes, auto } = play([[30, 'silence'], [30, 'groove']]);
  assert.equal(changes.length, 1);
  assert.equal(partOf('silence', false), null);
  assert.ok(auto.current);
});

test('late genre tags choose the base once, early in the song', () => {
  const auto = new AutoTheme();
  assert.ok(auto.update({ time: 0, key: 'k', tags: [], system: 'concert', moment: 'groove' }));
  const later = auto.update({ time: 6, key: 'k', tags: [tag('hip hop')], system: 'concert', moment: 'groove' });
  assert.equal(later.id, 'fire');
  assert.equal(auto.update({ time: 7, key: 'k', tags: [tag('hip hop')], system: 'concert', moment: 'groove' }), null);
  // too late in the song
  const auto2 = new AutoTheme();
  auto2.update({ time: 0, key: 'k', tags: [], system: 'concert', moment: 'groove' });
  assert.equal(auto2.update({ time: 60, key: 'k', tags: [tag('hip hop')], system: 'concert', moment: 'groove' }), null);
});

test('a new song picks again', () => {
  const auto = new AutoTheme();
  auto.update({ time: 0, key: 'one', tags: [tag('house')], moment: 'groove' });
  const next = auto.update({ time: 1, key: 'two', tags: [tag('house')], moment: 'groove' });
  assert.ok(next && next.fade === TIMING.fade);
});

test('the show cross-fades the palette over the fade time, with no snap', () => {
  const show = new Show({ count: 20, settings: { theme: 'auto', system: 'flow' } });
  const engine = show.active;
  const music = fakeMusic({ moment: 'groove' });
  let t = 1;
  for (let f = 0; f < 10; f++) show.render((t += 1 / FPS), music);
  show.autoTheme({ time: t, key: 'a', tags: [tag('hip hop')], system: 'flow', moment: 'groove' });
  assert.equal(show.settings.theme, 'auto');
  const start = Array.from(engine.palette.linear);
  const samples = [];
  for (let f = 0; f < 3 * FPS; f++) {
    show.render((t += 1 / FPS), music);
    samples.push(Array.from(engine.palette.linear));
  }
  const dist = (a, b) => a.reduce((s, v, i) => s + Math.abs(v - b[i]), 0);
  assert.ok(dist(start, samples[0]) < 0.1, 'first frame barely moved');
  let biggest = 0;
  for (let i = 1; i < samples.length; i++) biggest = Math.max(biggest, dist(samples[i - 1], samples[i]));
  assert.ok(biggest < 0.2, `step ${biggest}`);
  assert.ok(dist(start, samples.at(-1)) > 1, 'ended on the new theme');
  assert.ok(dist(samples[2.2 * FPS | 0], samples.at(-1)) < 1e-6, 'settled after 2 s');
});

test('choosing a normal theme leaves Auto', () => {
  const show = new Show({ count: 10, settings: { theme: 'auto' } });
  show.autoTheme({ time: 0, key: 'a', tags: [tag('rock')], moment: 'groove' });
  show.update({ theme: 'sunset' });
  assert.equal(show.settings.theme, 'sunset');
  assert.equal(show.active.autoOn, false);
});
