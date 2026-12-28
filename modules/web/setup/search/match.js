// Loose matching: parts of words, small typos and similar words all count, the closest first.
import { SIMILAR } from './words.js';

const wordsOf = (text) => String(text ?? '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f'’]/g, '').split(/[^\p{L}\p{N}]+/u).filter(Boolean);

/** How many letters to add, drop, change or swap with a neighbour to make `a` into `b`. */
export function typos(a, b) {
  let older = [];
  let last = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min(last[j] + 1, row[j - 1] + 1, last[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) row[j] = Math.min(row[j], older[j - 2] + 1);
    }
    [older, last] = [last, row];
  }
  return last[b.length];
}

const allowed = (word) => (word.length < 4 ? 0 : word.length < 7 ? 1 : 2);

/** How well one typed word fits one word of a name, 0 to 1. The last typed word may be unfinished. */
function closeness(typed, word) {
  if (typed === word) return 1;
  if (word.startsWith(typed)) return 0.85;
  if (typed.length > 2 && word.includes(typed)) return 0.6;
  const limit = allowed(typed);
  if (!limit) return 0;
  const off = Math.min(typos(typed, word), typos(typed, word.slice(0, typed.length)));
  return off <= limit ? 0.55 - off * 0.1 : 0;
}

const best = (typed, words) => words.reduce((top, word) => Math.max(top, closeness(typed, word)), 0);

/** Similar words for a typed one, also when it is mistyped. The first letter has to be right, or "light" is "night". */
const similarTo = (typed) => SIMILAR.filter((group) => typed.length > 2 && best(typed, group.filter((word) => word[0] === typed[0])) >= 0.35).flat();

/**
 * The entries that fit everything typed, best first. An entry is { name, place, about }: its name counts most,
 * then where it is, then its explanation. Of two alike, a `choice` that can be pressed comes first.
 */
export function search(entries, query, limit = 8) {
  const typed = wordsOf(query).map((word) => ({ word, similar: similarTo(word) }));
  if (!typed.length) return [];
  const found = [];
  for (const entry of entries) {
    const [name, place, about] = [entry.name, entry.place, entry.about].map(wordsOf);
    let score = 0;
    for (const { word, similar } of typed) {
      const direct = Math.max(best(word, name) * 10, best(word, place) * 4, word.length > 2 ? best(word, about) * 3 : 0);
      const alike = similar.some((other) => name.includes(other)) ? 3.5 : similar.some((other) => place.includes(other)) ? 3 : 0;
      const points = Math.max(direct, alike);
      if (!points) { score = 0; break; }
      score += points;
    }
    if (score) found.push({ entry, score: score - name.length * 0.05 + (entry.choice ? 0.2 : 0) });
  }
  return found.sort((a, b) => b.score - a.score).slice(0, limit).map(({ entry }) => entry);
}
