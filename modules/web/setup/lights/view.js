// The HTML of this group. Our own fixed text only; anything from the server is filled in by index.js.
export default `
  <div class="sg-cols">
    <section aria-labelledby="h-looks">
      <h3 class="h" id="h-looks">Quick looks</h3>
      <div class="box"><div class="setting"><div class="seg-group" id="looks"></div></div></div>
    </section>
    <section id="sec-effect" aria-labelledby="h-effect">
      <div class="hrow"><h3 class="h" id="h-effect">Effect</h3><span class="rhost" id="rh-effect"></span></div>
      <div class="box"><div class="setting"><div class="seg-group effects" id="effects"></div></div></div>
    </section>
  </div>
  <details class="fold" id="segments-box" hidden>
    <summary><span class="fold-title">Segments and placement</span><span class="fold-hint">Split the strip into parts, set which way each runs and where it is in the room</span></summary>
    <div class="fold-body stack tight">
      <p class="hint">Each row is a run of real LEDs. Top to bottom is the order the show runs through the room, so a chase can go from the left wall, behind the TV, to the right wall. LEDs in no row stay dark. Nothing changes on the ESP32.</p>
      <ol class="seg-rows" id="segments-rows" aria-label="Segments"></ol>
      <datalist id="segments-places"></datalist>
      <p class="problem" id="segments-problem" role="alert" hidden></p>
      <p class="hint" id="segments-summary" role="status"></p>
      <p class="hint" id="segments-read-note" role="status"></p>
      <div class="btn-row"><button type="button" class="b" id="segments-read">Read from the ESP32</button><button type="button" class="b" id="segments-add">Add segment</button><button type="button" class="b" id="segments-clear">Use one plain strip</button></div>
    </div>
  </details>
  <details class="fold" id="sec-strobe-setup">
    <summary><span class="fold-title">Strobe pattern</span><span class="fold-hint">Power, rhythm and which part of the strip flashes</span></summary>
    <div class="fold-body stack tight" id="strobe-body">
      <div class="slider">
        <div class="slider-head"><label for="s-strobePower">Power</label><output id="o-strobePower" for="s-strobePower">--</output><span class="rhost" id="rh-strobePower"></span></div>
        <input id="s-strobePower" type="range" min="0" max="1" step="0.01" value="0">
      </div>
      <div class="hrow"><p class="hint">Rhythm</p><span class="rhost" id="rh-strobePattern"></span></div>
      <div class="seg-group pats" id="strobe-patterns"></div>
      <div class="hrow"><p class="hint">Which part of the strip flashes</p><span class="rhost" id="rh-strobeShape"></span></div>
      <div class="seg-group" id="strobe-shapes"></div>
      <div id="steps-box">
        <div class="hrow"><p class="hint" id="editor-hint"></p><span class="rhost" id="rh-strobeSteps"></span></div>
        <div class="ed" id="steps" role="group" aria-label="My pattern, one bar"></div>
        <p class="hint" id="pattern-legacy" hidden>The Legacy look keeps its own strobe.</p>
      </div>
    </div>
  </details>
  <details class="fold cards-box" id="cards-box" hidden>
    <summary><span class="fold-title" id="h-cards">Tune each light style</span><span class="fold-hint">Sliders for Concert, Club and the others</span></summary>
    <div class="fold-body"><div class="cards" id="system-cards"></div></div>
  </details>
`;
