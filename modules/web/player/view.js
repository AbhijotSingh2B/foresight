import { icon } from '../core/icons.js';

const skip = '<path d="M3 4.5v15L16 12zM16 4.5v15L29 12z"/>';

export default `
  <div class="art" id="art">
    <svg class="art-note on" aria-hidden="true" id="art-note" viewBox="0 0 100 100" focusable="false"><ellipse cx="37" cy="68" rx="9" ry="7.5"/><ellipse cx="65" cy="62" rx="9" ry="7.5"/><path d="M41 32 74 25v37h-5V38l-23 5v25h-5z"/></svg>
    <img class="art-img" id="art-a" alt="" decoding="async"><img class="art-img" id="art-b" alt="" decoding="async">
    <button type="button" class="art-again" id="art-again" aria-label="Get the cover again" title="Get the cover again">${icon('refresh')}</button>
    <a class="art-mark" id="art-mark" target="_blank" rel="noopener noreferrer" aria-label="Cover from iTunes. Listen on Apple Music" title="Cover from iTunes. Listen on Apple Music" hidden><img src="badges/apple-music-icon.png" alt="" width="28" height="28"></a>
  </div>
  <div class="credit" id="art-credit" hidden>
    <a class="credit-note" id="credit-note" target="_blank" rel="noopener noreferrer"></a>
  </div>
  <div class="meta" id="meta">
    <h1 id="song-title">Waiting for the show</h1>
    <p class="dim" id="song-artist"></p>
  </div>
  <div class="scrub" id="scrub" data-idle>
    <input type="range" class="seek" id="seek" min="0" max="0" step="1" value="0" aria-label="Playback position" disabled>
    <div class="times" aria-hidden="true"><span id="time-now">0:00</span><span class="wait-note" id="wait-note" hidden></span><span class="seek-note" id="seek-note" hidden></span><span id="time-left">-0:00</span></div>
  </div>
  <div class="transport" id="transport" role="group" aria-label="Playback" data-idle>
    <button type="button" id="media-back" aria-label="Back: restart this song, press again for the previous song"><svg class="skip" viewBox="0 0 34 24" aria-hidden="true" focusable="false">${skip}</svg></button>
    <button type="button" id="media-toggle" aria-label="Play" data-playing="false"><svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path class="when-paused" d="M7 3.8v16.400a1 1 0 0 0 1.500.9L21 12.900a1 1 0 0 0 0-1.800L8.500 2.900A1 1 0 0 0 7 3.800z"/><g class="when-playing"><rect x="5" y="3.500" width="5" height="17" rx="1.500"/><rect x="14" y="3.500" width="5" height="17" rx="1.500"/></g></svg></button>
    <button type="button" id="media-next" aria-label="Next song"><svg class="skip" viewBox="0 0 34 24" aria-hidden="true" focusable="false">${skip}</svg></button>
  </div>`;
