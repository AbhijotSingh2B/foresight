# Lyrics search and languages: design and plan

Agreed with the owner 2026-12-25. Built in this order, tests first.

## Why
Lyrics were found for about half of the saved songs, partly because of our own search. Words in Gurmukhi and
Devanagari sat in spacing set for English.

## Approaches
- Fix the LRCLIB search (chosen): finds about 17 more of about 111 songs, no new service.
- Add NetEase (tested, dropped): 0 of 28 missed songs had words there; it has popular English and Hindi, not Punjabi.
- Other unofficial services (not tried): unclear terms, can break.

## What it does
- Search in steps until timed words are found: exact, all artists, first artist, title only. A result must have the
  same title and at least one artist in common.
- Same song with a different length: words show untimed, with an "Unconfirmed timing" button that applies the other
  version's timing. Press again to go back. Remembered per song.
- Setup, Song info, "Lyrics letters": As found, Gurmukhi or Devanagari, English. Used when LRCLIB has both.
- Noto Sans Gurmukhi and Devanagari ship with the page (OFL), with their own line spacing.

## Interfaces
- `lyrics/script.js`: `scriptOf(text)` is `'native'` (Indic letters) or `'roman'`.
- `lyrics/match.js`: `artistNames(text)`, `isSameSong(record, wanted)` (title and artist), `isMatch` (also length).
- `lyrics/answer.js`: `readRecords(records, wanted)` gives `{ status, lines?, plain?, unconfirmed?, other? }`.
- `LyricsLookup`: `script = 'any' | 'native' | 'roman'`, `useUnconfirmed(on)`; `current()` adds `unconfirmed` (lines) and
  `useUnconfirmed`. Cache file version 2; version 1 "none" answers are asked again.
- Messages: `{ type: 'lyricsTiming', on }`, `{ type: 'lyricsScript', script }`, from any page.
  `state.lyrics = { on, script }`.
- Page: `follow.js` `shown(message)` gives what to draw; `scriptLang(text)` gives `'pa' | 'hi' | ''`.

## Tasks
1. Search and answers (`modules/lyrics`).
2. Server messages and settings.
3. Page: button, Setup choice, fonts and spacing, fake server.
4. Docs, full `npm test`, check at 1280 and 375 wide.

## Added later
lrcmux (chosen by the owner after a test: 13 of 23 missed songs found): on by default, asked only when LRCLIB has no
timed words or is down, sent title and artist only.

## Left out
Other lyrics services, translation and transliteration of our own, Shahmukhi (Urdu letters) fonts.
