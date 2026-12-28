// The HTML of this group. Our own fixed text only; anything from the server is filled in by index.js.
export default `
  <section aria-labelledby="h-output">
    <h3 class="h" id="h-output">Strip</h3>
    <div class="box">
      <div class="setting">
        <label class="switch"><span class="switch-text">Send the show to the strip</span><input type="checkbox" role="switch" id="output-switch"><span class="switch-track" aria-hidden="true"></span></label>
      </div>
      <div class="setting">
        <dl class="facts">
          <div><dt>ESP32</dt><dd><span id="esp-status">--</span> <button type="button" class="b" id="ddp-reconnect" hidden>Reconnect DDP</button></dd></div>
          <div><dt>Current</dt><dd><span id="current-value">--</span><span class="fact-note" id="current-note" hidden></span></dd></div>
        </dl>
      </div>
    </div>
  </section>
  <section aria-labelledby="h-led">
    <h3 class="h" id="h-led">LED type in the preview</h3>
    <div class="box">
      <div class="setting">
        <div class="seg-group g2" id="led-type"></div>
        <p class="hint">Only changes how the preview is drawn. Follow ESP32 matches your strip.</p>
      </div>
    </div>
  </section>
`;
