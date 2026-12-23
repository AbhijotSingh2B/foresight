# web

The control page: plain JS ES modules in `modules/web/js`, no build. This file covers the cover art only.

## Cover art (`js/art.js`, `js/art-colors.js`, `js/covers.js`)
- With real artwork (`song.art`, only `/art/<id>` paths) the page shows it; the backdrop takes its colours from a 32 by 32 copy (`art-colors.js`, dimmed so text stays readable, and `accent.js` follows).
- Without artwork a default cover shows. `coverPicker()` turns the show's mood into a group, `calm` (silent, calm) or `lively` (groove, build, drop), held at least 6 s. `coverFor(group, key)` picks one cover of that group from `COVER_SETS` by a hash of `title|artist`, so a song keeps its cover.
  - calm: `metal` (the photo `cover-metal.jpg`, made by `dev/render-cover.js`), `ridge`, `ridge-metal`, `aurora`
  - lively: `circles` (inline SVG), `bauhaus`
- `ridge`, `ridge-metal`, `bauhaus` and `aurora` are canvas drawings in `covers.js` (`COVERS[id](ctx, size)`), deterministic, drawn once into `#art-gen` (360 px) when the cover changes. `style.css` shows one layer at a time by `#art-ph[data-cover]`.
- Add a cover: a draw function in `COVERS`, its id in `COVER_SETS`, and backdrop colours in `COVER_COLORS` (a test checks all three).
- Idea, not built: a unique cover per song from title, artist, mood and colours (the hash is already in place).
- Tests: `node --test modules/web/tests/art.test.js`.
