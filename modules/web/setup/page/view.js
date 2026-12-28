// The HTML of this group. Our own fixed text only; anything from the server is filled in by index.js.
export default `
  <section aria-labelledby="h-appearance">
    <h3 class="h" id="h-appearance">Appearance</h3>
    <div class="box">
      <div class="setting">
        <div class="seg-group groove" id="appearance"></div>
      </div>
    </div>
  </section>
  <section aria-labelledby="h-background">
    <h3 class="h" id="h-background">Background</h3>
    <div class="box">
      <div class="setting">
        <div class="seg-group groove" id="background"></div>
        <p class="hint">Cover and strip shows the song's artwork, softened, with the light of your strip rising from below.</p>
      </div>
    </div>
  </section>
  <section aria-labelledby="h-accent">
    <div class="hrow"><h3 class="h" id="h-accent">Accent colour</h3><span class="rhost" id="rh-accent"></span></div>
    <div class="box">
      <div class="setting">
        <div class="seg-group accents" id="accent-picker"></div>
      </div>
    </div>
  </section>
  <section aria-labelledby="h-performance">
    <h3 class="h" id="h-performance">Performance</h3>
    <div class="box">
      <div class="setting">
        <div class="seg-group groove" id="performance"></div>
        <p class="hint">Light turns animations off and draws the strip less often. Auto switches to Light by itself when this device struggles. Your lights never change.</p>
      </div>
      <div class="setting" id="paused-row" hidden><label class="switch"><span class="switch-text">Show the live strip</span><input type="checkbox" role="switch" id="paused-switch"><span class="switch-track" aria-hidden="true"></span></label></div>
    </div>
  </section>
  <section aria-labelledby="h-buttons">
    <h3 class="h" id="h-buttons">Buttons</h3>
    <div class="box">
      <div class="setting">
        <ol class="order" id="button-order"></ol>
        <p class="hint">Drag a row by its handle to move it. These choices are for this device only.</p>
      </div>
    </div>
  </section>
`;
