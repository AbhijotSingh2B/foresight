/**
 * Setup: a window over the player. On a phone, a list of groups and then one group; on a PC the list stays beside it.
 * To add a group: a folder with view.js (HTML) and index.js, default-exporting { id, name, icon, about, view, mount(ctx) },
 * listed in GROUPS. mount returns the hooks it wants, as every piece of the page does.
 */
import { $, make, setText } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { loadView } from '../core/markup.js';
import { animate, enter, leave } from '../core/motion.js';
import { load, save } from '../core/store.js';
import { PANELS } from '../panels/index.js';
import * as finder from './search/index.js';
import guide from './guide/index.js';
import common from './common/index.js';
import page from './page/index.js';
import lights from './lights/index.js';
import sound from './sound/index.js';
import music from './music/index.js';
import device from './device/index.js';
import advanced from './advanced/index.js';

export const GROUPS = [guide, common, page, lights, sound, music, device, advanced];

const row = (group) => `<button type="button" class="setup-row" id="sgtab-${group.id}"><span class="setup-icon">${icon(group.icon)}</span><span class="setup-row-text"><b>${group.name}</b><span class="dim">${group.about}</span></span>${icon('next')}</button>`;
const body = (group) => `<section class="group" id="sg-${group.id}" aria-labelledby="sgh-${group.id}" hidden><h2 class="group-name" id="sgh-${group.id}" tabindex="-1">${group.name}</h2>${group.view}</section>`;
const shell = `
  <div class="setup-card" id="setup-card">
    <header class="setup-head">
      <button type="button" class="setup-back" id="setup-back" hidden>${icon('back')}Setup</button>
      <h2 id="setup-name">Setup</h2>
      <button type="button" class="b primary" id="setup-close">Done</button>
    </header>
    <div class="setup-area" id="setup-area">${finder.view}</div>
    <nav class="setup-list" id="setup-list" aria-label="Setup groups"><div class="setup-rows">${GROUPS.map(row).join('')}</div></nav>
    <div class="setup-body" id="setup-body">${GROUPS.map(body).join('')}</div>
    ${finder.results}
  </div>`;

export function mount(ctx) {
  const box = $('setup');
  const { stage } = ctx;
  loadView(shell, box);
  let last = load('setupGroup', 'guide');
  let opener = null;
  if (!GROUPS.some(({ id }) => id === last)) last = 'guide';

  /** The group on screen, or '' for the phone's list. A PC always shows a group. */
  const shown = () => stage.now.setup || (ctx.isWide() ? last : '');

  function paint({ focus = false } = {}) {
    const id = shown();
    for (const group of GROUPS) {
      $(`sg-${group.id}`).hidden = group.id !== id;
      if (group.id === id && !find.searching) $(`sgtab-${group.id}`).setAttribute('aria-current', 'true');
      else $(`sgtab-${group.id}`).removeAttribute('aria-current');
    }
    const searching = find.searching;
    $('setup-area').hidden = !ctx.isWide() && id !== '';
    $('setup-list').hidden = !ctx.isWide() && (id !== '' || searching);
    $('setup-body').hidden = id === '' || searching;
    $('setup-back').hidden = ctx.isWide() || id === '';
    setText($('setup-name'), ctx.isWide() || id === '' ? 'Setup' : '');
    $('setup-body').scrollTop = 0;
    if (id) save('setupGroup', (last = id));
    if (focus) (id ? $(`sgh-${id}`) : $(`sgtab-${last}`)).focus?.({ preventScroll: true });
  }

  const find = finder.mountSearch({ ctx, groups: GROUPS, panels: PANELS, onChange: () => paint() });

  const back = () => stage.openSetup('');
  for (const { id } of GROUPS) $(`sgtab-${id}`).addEventListener('click', () => {
    find.clear();
    stage.openSetup(id);
  });
  $('setup-back').addEventListener('click', back);
  $('setup-close').addEventListener('click', stage.closeSetup);
  box.addEventListener('pointerdown', (event) => {
    if (event.target === box) stage.closeSetup();
  });
  box.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    if (!ctx.isWide() && stage.now.setup) back();
    else stage.closeSetup();
  });

  const away = () => (ctx.isWide() ? 'translateY(1rem) scale(0.98)' : 'translateY(2rem)');
  let started = false;

  const host = {
    stage(now, before) {
      if (now.setup === before.setup) return;
      ctx.hash.set(now.setup === null ? '' : 'setup');
      if (now.setup === null) {
        $('app').inert = false;
        find.clear();
        leave(box, away());
        opener?.focus?.({ preventScroll: true });
        return;
      }
      if (before.setup === null) {
        opener = document.activeElement;
        box.hidden = false;
        $('app').inert = true;
        paint({ focus: true });
        enter(box, away());
      } else {
        paint({ focus: true });
        const from = now.setup ? '1.5rem' : '-1.5rem';
        const moving = ctx.isWide() ? $('setup-body') : now.setup ? $('setup-body') : $('setup-list');
        animate(moving, [{ opacity: 0, transform: ctx.isWide() ? 'translateY(0.5rem)' : `translateX(${from})` }, { opacity: 1, transform: 'none' }], { duration: 260 });
      }
    },
    width: () => paint(),
    hello(message) {
      if (started) return;
      started = true;
      // The very first time on the PC, the guide opens by itself.
      const first = !message.isPhone && message.setup?.first && !load('setupSeen', false);
      if (first) save('setupSeen', true);
      if (first || location.hash === '#setup') stage.openSetup(first ? 'guide' : '');
    },
  };
  const mounted = GROUPS.map((group) => group.mount(ctx) ?? {});
  paint();
  return [host, ...mounted];
}
