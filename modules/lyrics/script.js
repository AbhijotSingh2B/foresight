// Which letters a text is written in. Pure.
const INDIC = /[\u0900-\u0963\u0966-\u0D7F]/g;
const LETTERS = /\p{L}/gu;

/** 'native' for Gurmukhi, Devanagari and the other Indian scripts, 'roman' for everything else. */
export function scriptOf(text) {
  const indic = text.match(INDIC)?.length ?? 0;
  const letters = text.match(LETTERS)?.length ?? 0;
  return indic > 0 && indic >= letters * 0.3 ? 'native' : 'roman';
}

// A word no one writes: it begins with a vowel sign or dot, or has English letters stuck to Indian ones.
const BROKEN = /^\p{M}|\p{Script=Latin}[\u0900-\u0D7F]|[\u0900-\u0D7F]\p{Script=Latin}/u;
const HAS_INDIC = /[\u0900-\u0D7F]/;

/** True for text that was turned into Indian letters one by one: some LRCLIB records hold nothing else. */
export function isGarbled(text) {
  const words = text.replace(/\[[^\]]*\]/g, ' ').split(/[^\p{L}\p{M}]+/u).filter((word) => HAS_INDIC.test(word));
  return words.filter((word) => BROKEN.test(word)).length > words.length * 0.15;
}
