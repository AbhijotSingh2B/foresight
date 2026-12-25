import { icon } from '../core/icons.js';

export default `
  <div class="lyric-tools">
    <button type="button" class="round lyric-timing" id="lyric-timing" aria-label="Unconfirmed timing" aria-describedby="lyric-tip" aria-pressed="false" hidden>${icon('timing')}</button>
    <span class="lyric-tip" id="lyric-tip" role="status"></span>
  </div>
  <ol class="lyric-track" id="lyric-track"></ol>`;
