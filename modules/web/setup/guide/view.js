// The HTML of this group. Our own fixed text only; anything from the server is filled in by index.js.
export default `
  <p id="setup-progress"></p>
  <p class="hint">Each card says what is wrong and what to press. Every setting is still in the other groups.</p>
  <div class="wiz-scan" id="setup-scan" hidden></div>
  <ol class="wiz" id="setup-items" aria-label="Setup checklist"></ol>
  <div class="btn-row"><button type="button" class="b" id="setup-done" hidden>Mark setup as finished</button></div>
`;
