// The HTML of this group. Our own fixed text only; anything from the server is filled in by index.js.
export default `
  <section aria-labelledby="h-stream">
    <h3 class="h" id="h-stream">Strip streaming</h3>
    <div class="box">
      <div class="setting">
        <label class="switch"><span class="switch-text">Stream the show to the strip (DDP)</span><input type="checkbox" role="switch" id="output-switch-common"><span class="switch-track" aria-hidden="true"></span></label>
        <p class="hint">Off leaves the ESP32 showing WLED's own colour. The preview keeps running.</p>
      </div>
    </div>
  </section>
  <section id="delay-box" aria-labelledby="h-delay" hidden>
    <h3 class="h" id="h-delay">Match lights to sound</h3>
    <div class="box">
      <div class="setting">
        <div class="with-reset"><label class="switch"><span class="switch-text">Delay the sound so it lines up with the lights</span><input type="checkbox" role="switch" id="delay-switch" aria-describedby="delay-hint delay-state"><span class="switch-track" aria-hidden="true"></span></label><span class="rhost" id="rh-delayOn"></span></div>
        <p class="hint" id="delay-hint">To use it, send Spotify or your browser to CABLE Input in Windows sound settings.</p>
        <p class="problem" id="delay-problem" role="alert" hidden></p>
        <p class="hint" id="delay-state" role="status"></p>
      </div>
      <div class="setting">
        <div class="slider">
          <div class="slider-head"><label for="delay-seconds">Delay</label><output id="o-delay-seconds" for="delay-seconds">--</output><span class="rhost" id="rh-delaySeconds"></span></div>
          <input id="delay-seconds" type="range" min="0.5" max="3" step="0.1" value="1.5">
        </div>
      </div>
    </div>
  </section>
  <section id="sec-power" aria-labelledby="h-power">
    <h3 class="h" id="h-power">Power</h3>
    <div class="box">
      <div class="setting">
        <div class="slider">
          <div class="slider-head"><label for="power-limit">Power limit</label><output id="o-power-limit" for="power-limit">--</output><span class="rhost" id="rh-powerLimit"></span></div>
          <input id="power-limit" type="range" min="200" max="850" step="50" value="850" aria-describedby="power-hint">
        </div>
        <p class="hint" id="power-hint"></p>
      </div>
    </div>
  </section>
  <section id="sec-genre" aria-labelledby="h-genre">
    <h3 class="h" id="h-genre">Song info</h3>
    <div class="box">
      <div class="setting">
        <div class="with-reset"><label class="switch"><span class="switch-text">Look up each song's genre online</span><input type="checkbox" role="switch" id="genre-switch" aria-describedby="genre-hint"><span class="switch-track" aria-hidden="true"></span></label><span class="rhost" id="rh-genreLookup"></span></div>
        <p class="hint" id="genre-hint">Sends only the title and artist to MusicBrainz, so Auto can pick a better style.</p>
      </div>
      <div class="setting">
        <div class="with-reset"><label class="switch"><span class="switch-text">Find lyrics online</span><input type="checkbox" role="switch" id="lyrics-switch" aria-describedby="lyrics-hint"><span class="switch-track" aria-hidden="true"></span></label><span class="rhost" id="rh-lyricsLookup"></span></div>
        <p class="hint" id="lyrics-hint">Sends the title, artist, album and length to LRCLIB while this page is open.</p>
      </div>
      <div class="setting">
        <div class="with-reset"><label class="switch"><span class="switch-text">Also try lrcmux for lyrics</span><input type="checkbox" role="switch" id="lrcmux-switch" aria-describedby="lrcmux-hint"><span class="switch-track" aria-hidden="true"></span></label><span class="rhost" id="rh-lyricsFallback"></span></div>
        <p class="hint" id="lrcmux-hint">On by default. When LRCLIB has no timed words or is down, sends the song title and artist to lrcmux.</p>
      </div>
      <div class="setting">
        <div class="hrow"><p class="setting-name">Cover pictures from</p><span class="rhost" id="rh-coverSource"></span></div>
        <div class="seg-group groove" id="cover-source" aria-describedby="cover-hint"></div>
        <p class="hint" id="cover-hint">YouTube sends the song title and artist to Google (YouTube Music), and to Apple when YouTube has no match. iTunes sends them to Apple only. Art Archive sends them to MusicBrainz. Player's own sends nothing.</p>
      </div>
      <div class="setting">
        <p class="setting-name" id="lyric-script-label">Lyrics letters</p>
        <div class="seg-group groove" id="lyric-script"></div>
        <p class="hint">Used when a song has both.</p>
      </div>
    </div>
  </section>
  <section id="pc-only" aria-labelledby="h-pc" hidden>
    <h3 class="h" id="h-pc">Phone remote</h3>
    <div class="box">
      <div class="setting">
        <label class="switch"><span class="switch-text">Control from a phone</span><input type="checkbox" role="switch" id="phone-switch"><span class="switch-track" aria-hidden="true"></span></label>
        <div class="phone-info" id="phone-info" hidden>
          <div class="phone-qr" id="phone-qr-box">
            <canvas id="phone-qr" role="img" aria-label="QR code that connects a phone to the light show"></canvas>
            <p class="hint">On the same Wi-Fi, point the phone's camera at the code to open the page. Nothing to type.</p>
          </div>
          <p class="hint">Or type this address on the phone</p>
          <p class="big-url" id="phone-url"></p>
          <div id="phone-pin-box" hidden>
            <p class="hint">PIN</p>
            <p class="big-pin" id="phone-pin"></p>
          </div>
        </div>
      </div>
      <div class="setting">
        <label class="switch"><span class="switch-text">Ask for a PIN</span><input type="checkbox" role="switch" id="phone-pin-switch" aria-describedby="phone-pin-hint"><span class="switch-track" aria-hidden="true"></span></label>
        <p class="hint" id="phone-pin-hint">Off by default: any device on your home Wi-Fi that opens the address (or scans the code) can control the show and the PC's playback while phone control is on. Turn this on to ask for a 6-digit PIN first; it signs every phone out.</p>
      </div>
    </div>
  </section>
`;
