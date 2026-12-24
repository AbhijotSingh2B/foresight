import { make } from '../../core/dom.js';

/** The button rows: drag by the handle, or Up and Down for the keyboard, and a switch to hide one. */
export function createOrder({ list, buttons }) {
  function tool(text, label, disabled, onClick) {
    const button = make('button', 'b', text);
    button.type = 'button';
    button.disabled = disabled;
    button.setAttribute('aria-label', label);
    button.addEventListener('click', onClick);
    return button;
  }

  /** While dragging, the rows only shift on screen; the new order is saved on release. */
  function draggable(handle, row, id, index) {
    let drag = null;
    const rows = () => [...list.children];
    const end = (commit) => {
      if (!drag) return;
      const { to } = drag;
      drag = null;
      row.classList.remove('dragging');
      for (const other of rows()) other.style.transform = '';
      if (commit && to !== index) buttons.move(id, to);
    };
    handle.addEventListener('pointerdown', (event) => {
      if (event.button !== 0) return;
      event.preventDefault();
      drag = { from: event.clientY, to: index, height: row.offsetHeight };
      row.classList.add('dragging');
      handle.setPointerCapture(event.pointerId);
    });
    handle.addEventListener('pointermove', (event) => {
      if (!drag) return;
      const by = event.clientY - drag.from;
      const all = rows();
      drag.to = Math.min(all.length - 1, Math.max(0, index + Math.round(by / drag.height)));
      all.forEach((other, i) => {
        const shift = i > index && i <= drag.to ? -drag.height : i < index && i >= drag.to ? drag.height : 0;
        other.style.transform = `translateY(${other === row ? by : shift}px)`;
      });
    });
    handle.addEventListener('pointerup', () => end(true));
    handle.addEventListener('pointercancel', () => end(false));
  }

  function paint() {
    const focused = document.activeElement?.getAttribute?.('aria-label');
    const all = buttons.list();
    list.replaceChildren(...all.map(({ id, name, shown }, i) => {
      const row = make('li', 'order-row');
      const handle = make('span', 'handle');
      handle.setAttribute('aria-hidden', 'true');
      const label = make('label', 'switch');
      const input = make('input');
      input.type = 'checkbox';
      input.setAttribute('role', 'switch');
      input.setAttribute('aria-label', `Show ${name}`);
      input.checked = shown;
      input.addEventListener('change', () => buttons.show(id, input.checked));
      const track = make('span', 'switch-track');
      track.setAttribute('aria-hidden', 'true');
      label.append(input, track);
      row.append(handle, make('span', 'order-name', name),
        tool('Up', `Move ${name} up`, i === 0, () => buttons.move(id, i - 1)),
        tool('Down', `Move ${name} down`, i === all.length - 1, () => buttons.move(id, i + 1)), label);
      draggable(handle, row, id, i);
      return row;
    }));
    // The rows are new, so give the keyboard its place back.
    if (focused) [...(list.querySelectorAll?.('button, input') ?? [])].find((el) => el.getAttribute('aria-label') === focused)?.focus();
  }
  buttons.onChange(paint);
  paint();
}
