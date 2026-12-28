import { icon } from '../core/icons.js';

const row = (scope, label) => `
      <div class="lyric-delay-row" role="group" aria-label="${label}">
        <span class="lyric-delay-name">${label}</span>
        <output id="lyric-delay-${scope}"></output>
        <button type="button" class="b" id="lyric-delay-${scope}-earlier">Earlier</button>
        <button type="button" class="b" id="lyric-delay-${scope}-later">Later</button>
      </div>`;

export default `
  <div class="lyric-tools">
    <button type="button" class="round lyric-tool" id="lyric-delay" aria-label="Lyrics delay" title="Lyrics delay" aria-expanded="false" aria-controls="lyric-delay-menu" hidden>${icon('shift')}</button>
    <button type="button" class="round lyric-tool" id="lyric-timing" aria-label="Unconfirmed timing" aria-describedby="lyric-tip" aria-pressed="false" hidden>${icon('timing')}</button>
    <span class="lyric-tip" id="lyric-tip" role="status"></span>
    <div class="lyric-delay-menu" id="lyric-delay-menu" hidden>${row('song', 'This song')}${row('all', 'All songs')}
      <button type="button" class="b" id="lyric-delay-reset">Reset</button>
    </div>
  </div>
  <div class="lyric-scroll" id="lyric-scroll" tabindex="0" role="group" aria-label="Words of the song"><ol class="lyric-track" id="lyric-track"></ol></div>
  <button type="button" class="b primary lyric-back" id="lyric-back" hidden>Back to the song</button>`;
