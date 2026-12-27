import { createDismissed } from '../../core/dismissed.js';
import { $, make, setText } from '../../core/dom.js';
import { drawQr } from '../../core/qr.js';
import { messagesFor, noteFor, nudgeText, progressText, usable } from './actions.js';

const STATUS_WORDS = { ok: 'Done', todo: 'To do', problem: 'Fix this' };

/**
 * The guided setup (Setup, Start here). The server sends a checklist; each item is one card: a status word,
 * one line saying what is wrong, and the buttons that fix it. `onOpen` jumps to the full settings of a group.
 */
export function createSetup({ send, isPhone = () => false, context = () => ({}), openGroup = () => {}, onNotice = () => {} }) {
  const list = $('setup-items');
  const progress = $('setup-progress');
  const scanBox = $('setup-scan');
  const nudge = $('setup-nudge');
  const dismissed = createDismissed('closedSetupNotice');
  let setup = null;
  let shape = '';
  let notice = null;

  const press = (id) => {
    for (const message of messagesFor(id, context())) send(message);
  };

  function button(label, id, primary = false) {
    const b = make('button', primary ? 'b chip primary' : 'b chip', label);
    b.type = 'button';
    // Say something happened: the answer comes back a moment later (a scan or a registry read takes a second or more).
    b.addEventListener('click', () => {
      press(id);
      b.disabled = true;
      b.textContent = 'Working...';
      setTimeout(() => { b.disabled = false; b.textContent = label; }, 1500);
    });
    return b;
  }

  function card(item) {
    const phone = isPhone();
    const root = make('li', 'wiz-item');
    root.dataset.status = item.status;
    const head = make('div', 'wiz-head');
    head.append(make('span', 'wiz-status', STATUS_WORDS[item.status] ?? ''), make('h4', 'wiz-title', item.title));
    if (item.optional) head.append(make('span', 'wiz-opt', 'Optional'));
    root.append(head, make('p', 'wiz-line', item.line));
    if (!usable(item, phone)) {
      if (item.status !== 'ok') root.append(make('p', 'hint', 'Finish this one on the PC.'));
      return root;
    }
    const row = make('div', 'btn-row');
    item.actions.forEach((a, i) => row.append(button(a.label, a.id, i === 0 && item.status !== 'ok')));
    if (item.link) {
      const a = make('a', 'b chip', item.linkLabel || 'Open');
      a.href = item.link;
      row.append(a);
    }
    if (item.qr) {
      const canvas = make('canvas', 'wiz-qr');
      canvas.setAttribute('role', 'img');
      canvas.setAttribute('aria-label', 'QR code that connects a phone to the light show');
      drawQr(canvas, item.qr, 5);
      root.append(canvas);
    }
    if (row.childElementCount) root.append(row);
    const note = noteFor(item, setup);
    if (note) root.append(make('p', 'hint', note));
    return root;
  }

  function paintScan() {
    const found = setup?.scan?.found ?? [];
    scanBox.hidden = isPhone() || (!setup?.scan?.running && !found.length);
    scanBox.replaceChildren();
    if (scanBox.hidden) return;
    scanBox.append(make('h4', 'wiz-title', setup.scan.running ? 'Looking on your Wi-Fi' : `Found ${found.length} on your Wi-Fi`));
    for (const d of found) {
      const row = make('div', 'wiz-found');
      row.append(make('span', '', `${d.name || 'WLED'}  ${d.host}  ${d.count} LEDs`));
      const b = make('button', 'b chip', 'Use this one');
      b.type = 'button';
      b.addEventListener('click', () => send({ type: 'setupUse', host: d.host }));
      row.append(b);
      scanBox.append(row);
    }
  }

  function paint() {
    setText(progress, progressText(setup));
    const key = JSON.stringify([setup?.items, setup?.checkedAt, setup?.shortcuts, isPhone()]);
    if (key !== shape) {
      shape = key;
      list.replaceChildren(...(setup?.items ?? []).map(card));
    }
    paintScan();
    $('setup-done').hidden = !setup || isPhone();
    setText($('setup-done'), setup?.done ? 'Show the guide as unfinished' : 'Mark setup as finished');
    const text = nudgeText(setup);
    // Remembered with what is wrong, so another problem shows the notice again.
    notice = { id: 'setup', text: [text, ...(setup?.items ?? []).filter((item) => item.status === 'problem').map((item) => item.id)].join('|') };
    nudge.hidden = !setup || dismissed.open(text ? [notice] : []).length === 0;
    setText($('setup-nudge-text'), text);
    onNotice();
  }

  $('setup-done').addEventListener('click', () => send({ type: 'setupDone', on: !setup?.done }));
  $('setup-nudge-open').addEventListener('click', () => openGroup());
  $('setup-nudge-dismiss').addEventListener('click', () => {
    dismissed.add(notice);
    paint();
    $('setup-open').focus({ preventScroll: true });
  });

  return {
    apply(next) {
      setup = next && typeof next === 'object' ? next : null;
      paint();
    },
    get info() {
      return setup;
    },
  };
}
