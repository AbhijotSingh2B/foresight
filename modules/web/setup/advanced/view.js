// The HTML of this group. Our own fixed text only; anything from the server is filled in by index.js.
export default `
  <section aria-labelledby="h-log">
    <h3 class="h" id="h-log">Event log</h3>
    <div class="box">
      <div class="setting">
        <textarea class="log-text" id="log-text" readonly spellcheck="false" aria-labelledby="h-log" wrap="off"></textarea>
        <div class="btn-row"><button type="button" class="b" id="log-copy" aria-live="polite">Copy log</button></div>
      </div>
    </div>
  </section>
  <section id="version-box" aria-labelledby="h-version" hidden>
    <h3 class="h" id="h-version">Version</h3>
    <div class="box">
      <div class="setting">
        <div class="hrow"><span id="version-text"></span><button type="button" class="b" id="version" aria-live="polite">Copy</button></div>
      </div>
    </div>
  </section>
`;
