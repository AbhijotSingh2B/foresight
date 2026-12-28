// The HTML of this group. Our own fixed text only; anything from the server is filled in by index.js.
export default `
  <section aria-labelledby="h-heard">
    <h3 class="h" id="h-heard">What it hears</h3>
    <div class="box">
      <div class="setting">
        <dl class="facts"><div><dt>Sound</dt><dd id="sound-status">--</dd></div></dl>
      </div>
    </div>
  </section>
  <section id="timing-box" aria-labelledby="h-timing" hidden>
    <h3 class="h" id="h-timing">Light timing</h3>
    <div class="box">
      <div class="setting">
        <div class="slider">
          <div class="slider-head"><label for="timing-ms">Lights later (<span id="timing-mode">Live</span>)</label><output id="o-timing-ms" for="timing-ms">0 ms</output><span class="rhost" id="rh-timing"></span></div>
          <input id="timing-ms" type="range" min="0" max="300" step="1" value="0" aria-describedby="timing-note timing-hint">
        </div>
        <p class="hint" id="timing-note">Live mode can't run ahead of the sound.</p>
      </div>
      <div class="setting">
        <div class="btn-row">
          <button type="button" class="b" id="timing-minus" aria-label="10 milliseconds earlier">-10</button>
          <button type="button" class="b" id="timing-plus" aria-label="10 milliseconds later">+10</button>
          <button type="button" class="b" id="sync-check" aria-pressed="false">Sync check</button>
          <button type="button" class="b" id="sync-mic" aria-pressed="false" aria-describedby="sync-mic-hint">Measure with microphone</button>
        </div>
        <p class="hint" id="timing-hint">Sync check flashes the strip and clicks for 20 s. In Delayed mode, send this browser to CABLE Input too, so the clicks are delayed like the music. Move the slider until each flash lands on a click.</p>
        <p class="hint" id="sync-mic-hint">Measure with microphone runs the sync check and listens for the clicks through this PC's microphone, then sets the slider for you. Only the click times are used; no sound is recorded or saved.</p>
        <p class="hint" id="sync-mic-result" role="status" aria-live="polite" hidden></p>
      </div>
    </div>
  </section>
`;
