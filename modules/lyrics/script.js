// Which letters a text is written in. Pure.
const INDIC = /[\u0900-\u0963\u0966-\u0D7F]/g;
const LETTERS = /\p{L}/gu;

/** 'native' for Gurmukhi, Devanagari and the other Indian scripts, 'roman' for everything else. */
export function scriptOf(text) {
  const indic = text.match(INDIC)?.length ?? 0;
  const letters = text.match(LETTERS)?.length ?? 0;
  return indic > 0 && indic >= letters * 0.3 ? 'native' : 'roman';
}
