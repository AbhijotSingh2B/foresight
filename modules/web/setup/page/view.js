export default `
  <section class="rows" aria-labelledby="h-appearance">
    <h3 class="h" id="h-appearance">Appearance</h3>
    <div class="seg-group groove" id="appearance"></div>
  </section>
  <section class="rows" aria-labelledby="h-background">
    <h3 class="h" id="h-background">Background</h3>
    <div class="seg-group groove" id="background"></div>
    <p class="hint">Cover and strip shows the song's artwork, softened, with the light of your strip rising from below.</p>
  </section>
  <section class="rows" aria-labelledby="h-accent">
    <div class="hrow"><h3 class="h" id="h-accent">Accent colour</h3><span class="rhost" id="rh-accent"></span></div>
    <div class="seg-group accents" id="accent-picker"></div>
  </section>
  <section class="rows" aria-labelledby="h-performance">
    <h3 class="h" id="h-performance">Performance</h3>
    <div class="seg-group groove" id="performance"></div>
    <p class="hint">Light turns animations off and draws the strip less often. Auto switches to Light by itself when this device struggles. Your lights never change.</p>
    <label class="switch" id="paused-row" hidden><span class="switch-text">Show the live strip</span><input type="checkbox" role="switch" id="paused-switch"><span class="switch-track" aria-hidden="true"></span></label>
  </section>
  <section class="rows" aria-labelledby="h-buttons">
    <h3 class="h" id="h-buttons">Buttons</h3>
    <ol class="order" id="button-order"></ol>
    <p class="hint">Drag a row by its handle to move it. These choices are for this device only.</p>
  </section>`;
