// Choices kept in this browser. A blocked or damaged store never breaks the page: the default is used instead.
const PREFIX = 'lightshow.';

export function load(key, fallback = null) {
  try {
    const raw = localStorage.getItem(PREFIX + key);
    return raw === null ? fallback : JSON.parse(raw);
  } catch {
    return fallback;
  }
}

export function save(key, value) {
  try {
    localStorage.setItem(PREFIX + key, JSON.stringify(value));
  } catch {
    // The choice lasts until the page closes.
  }
}
