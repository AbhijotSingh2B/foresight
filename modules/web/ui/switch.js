/**
 * An on/off switch the server has the last word on. `send(on)` tells the server; follow(value) shows what it says,
 * except just after the owner pressed it, so an old answer can't flip it back.
 */
export function serverSwitch(input, { sync, send }) {
  const key = input.id;
  input.addEventListener('change', () => {
    sync.edit(key, input.checked);
    send(input.checked);
  });
  return {
    get on() {
      return input.checked;
    },
    follow(value) {
      const accepted = sync.merge({ [key]: Boolean(value) });
      if (key in accepted) input.checked = accepted[key];
    },
    set(on) {
      input.checked = on;
      sync.edit(key, on);
      send(on);
    },
  };
}
