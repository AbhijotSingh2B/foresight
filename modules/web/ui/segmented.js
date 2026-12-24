import { make } from '../core/dom.js';

// Radio group drawn as a row of large buttons. Native radios give arrow-key navigation and screen reader roles.
export function segmented(container, { name, label, options, onChange, render }) {
  container.setAttribute('role', 'radiogroup');
  container.setAttribute('aria-label', label);
  let inputs = [];
  let current;

  function setOptions(list) {
    container.replaceChildren();
    inputs = list.map((option) => {
      const wrapper = make('label', 'seg');
      const input = make('input');
      input.type = 'radio';
      input.name = name;
      input.value = option.value;
      input.addEventListener('change', () => input.checked && onChange(option.value));
      const face = make('span', 'seg-face');
      if (render) render(face, option);
      else face.textContent = option.label;
      wrapper.append(input, face);
      container.append(wrapper);
      return input;
    });
    set(current);
  }

  function set(value) {
    current = value;
    for (const input of inputs) input.checked = input.value === String(value);
  }

  setOptions(options);
  return { set, setOptions };
}
