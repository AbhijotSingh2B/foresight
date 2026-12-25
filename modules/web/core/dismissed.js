import { load, save } from './store.js';

/**
 * Notices the owner closed on this device, kept as { id: text }. One stays closed until its problem is over (or says
 * something new), so the same problem shows again the next time it happens.
 */
export function createDismissed(key) {
  let closed = load(key);
  if (!closed || typeof closed !== 'object') closed = {};
  const keep = (next) => save(key, (closed = next));
  return {
    add: ({ id, text }) => keep({ ...closed, [id]: text }),
    /** The notices still to show, from every one that is true now. Forgets the closed ones that are over. */
    open(notices) {
      const current = Object.fromEntries(notices.filter(({ id, text }) => closed[id] === text).map(({ id, text }) => [id, text]));
      if (Object.keys(current).length !== Object.keys(closed).length) keep(current);
      return notices.filter(({ id }) => !(id in current));
    },
  };
}
