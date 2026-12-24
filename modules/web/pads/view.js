import { icon } from '../core/icons.js';

const pad = (id, label, name, attributes, key) => `
    <button type="button" class="pad" id="pad-${id}" data-pad="${id}" ${attributes} aria-keyshortcuts="${key}" title="${label}: ${key} key"><span class="pad-face">${icon(name)}</span>${label}</button>`;

export default `
  <p class="sr" id="override-live" aria-live="polite"></p>
  <div class="pad-notes">
    <p class="pad-note" id="override" hidden></p>
    <button type="button" class="pad-note b" id="not-drop" hidden>That wasn't a drop</button>
  </div>
  <div class="pad-row" id="pad-row">${pad('strobe', 'Strobe', 'bolt', 'aria-pressed="false"', 'Space')}${pad('blackout', 'Blackout', 'moon', 'aria-pressed="false"', 'B')}${pad('burst', 'Burst', 'burst', '', 'C')}${pad('drop', 'Drop', 'drop', '', 'D')}
  </div>`;
