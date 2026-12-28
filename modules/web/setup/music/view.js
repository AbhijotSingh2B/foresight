// The HTML of this group. Our own fixed text only; anything from the server is filled in by index.js.
export default `
  <section id="airplay-box" aria-labelledby="h-airplay" hidden>
    <h3 class="h" id="h-airplay">AirPlay receiver</h3>
    <div class="box">
      <div class="setting">
        <label class="switch"><span class="switch-text">Receive AirPlay audio</span><input type="checkbox" role="switch" id="airplay-switch" aria-describedby="airplay-hint airplay-state"><span class="switch-track" aria-hidden="true"></span></label>
        <p class="hint" id="airplay-hint">On iPhone: Control Center, AirPlay, Light show. If it doesn't appear, allow it in Windows Firewall and set Wi-Fi to Private.</p>
        <p class="problem" id="airplay-problem" role="alert" hidden></p>
        <p class="hint" id="airplay-state" role="status"></p>
      </div>
    </div>
  </section>
  <section id="speakers-box" aria-labelledby="h-speakers" hidden>
    <h3 class="h" id="h-speakers">Speakers</h3>
    <div class="box">
      <div class="setting">
        <div class="speaker-list" id="speakers-rows"></div>
        <p class="hint" id="speakers-state" role="status"></p>
        <p class="hint" id="speakers-hint">Plays the PC's sound, including AirPlay from your phone, on every ticked speaker at once. For Spotify and browsers this only applies to sound sent to CABLE Input.</p>
      </div>
      <div class="setting" id="speakers-align" hidden>
        <p class="hint" id="speakers-align-hint">Line up the speakers: add a little delay to the ones that play too early.</p>
        <div id="speakers-sliders"></div>
      </div>
      <div class="setting" id="speakers-presets" hidden>
        <p class="hint">Timing for each speaker: save the Delayed seconds and light timing you tuned, and they come back when it is the first ticked speaker.</p>
        <div id="speakers-preset-rows"></div>
      </div>
    </div>
  </section>
  <section id="sec-demo" aria-labelledby="h-demo">
    <h3 class="h" id="h-demo">Try without music</h3>
    <div class="box">
      <div class="setting">
        <div class="btn-row"><button type="button" class="b" id="demo-button" aria-pressed="false">Play demo track</button></div>
        <p class="hint" id="demo-note" role="status"></p>
      </div>
    </div>
  </section>
  <section id="teach-box" aria-labelledby="h-teach" hidden>
    <h3 class="h" id="h-teach">Song memory</h3>
    <div class="box">
      <div class="setting">
        <div class="with-reset"><label class="switch"><span class="switch-text">Let the pads teach song memory</span><input type="checkbox" role="switch" id="teach-switch" aria-describedby="teach-hint"><span class="switch-track" aria-hidden="true"></span></label><span class="rhost" id="rh-teachSongs"></span></div>
        <p class="hint" id="teach-hint">Off: drops and flashes you trigger with the pads play live and are not saved.</p>
      </div>
    </div>
  </section>
`;
