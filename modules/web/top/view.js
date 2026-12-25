import { icon } from '../core/icons.js';

export const bar = `
  <h2 class="brand" role="img" aria-label="Foresight light show"></h2>
  <div class="top-end">
    <p class="conn" role="status"><span id="conn-text">Connecting</span><span id="delay-ind" hidden></span></p>
    <button type="button" class="round" id="setup-open" aria-label="Setup">${icon('settings')}</button>
  </div>`;

export const notes = `
  <div class="banner" id="banner" role="status" aria-live="polite" hidden></div>
  <p class="nudge" id="setup-nudge" hidden><span class="banner-text" id="setup-nudge-text"></span> <button type="button" class="b" id="setup-nudge-open">Open</button><button type="button" class="dismiss" id="setup-nudge-dismiss" aria-label="Dismiss the setup notice"></button></p>`;
