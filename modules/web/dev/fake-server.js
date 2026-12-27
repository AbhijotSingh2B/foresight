// Development stand-in for the real server: serves this folder and speaks the /live contract with moving data.
import http from 'node:http';
import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import AUTO_CONFIG from '../../pick/config.js';
import { SYSTEMS as REAL_SYSTEMS } from '../../show/systems/index.js';
import { THEMES } from '../../show/themes.js';
import { SPEAKER_KINDS, buildChecklist, remaining } from '../../server/setup-checks.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const TYPES = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webmanifest': 'application/manifest+json' };

// The real configs, so the page sees the same kinds and sliders as with the real server.
const SYSTEMS = REAL_SYSTEMS.map(({ id, name, description, patterns, kind, sliders }) => ({ id, name, description, patterns, kind, sliders }));
const AUTO = { name: AUTO_CONFIG.name, kind: AUTO_CONFIG.kind, sliders: AUTO_CONFIG.sliders };
const VERSION = '2.0.0+fake';
const PATTERNS = [
  { id: 'auto', name: 'Auto' },
  { id: 'fast', name: 'Fast' },
  { id: 'beat', name: 'Every beat', steps: 'x...x...x...x...' },
  { id: 'double', name: 'Double', steps: 'x.x.x.x.x.x.x.x.' },
  { id: 'offbeat', name: 'Offbeat', steps: '..x...x...x...x.' },
  { id: 'gallop', name: 'Gallop', steps: 'x.xxx.xxx.xxx.xx' },
  { id: 'rise', name: 'Speed up', steps: 'x...x...x.x.xxxx' },
  { id: 'custom', name: 'My pattern' },
];
const LOOKS = [
  { id: 'party', name: 'Party', settings: { theme: 'neon', brightness: 0.9, energy: 0.9, strobeMode: 'full', autoStrobe: true } },
  { id: 'chill', name: 'Chill', settings: { theme: 'ocean', brightness: 0.5, energy: 0.2, strobeMode: 'off', autoStrobe: false } },
  { id: 'movie', name: 'Movie', settings: { theme: 'sunset', brightness: 0.25, energy: 0.1, strobeMode: 'off', autoStrobe: false } },
];
const EFFECTS = ['auto', 'pulse', 'chase', 'sparkle', 'wash'];
const SONGS = [
  { key: 'a', title: 'Midnight Run', artist: 'Kite & Lantern', album: 'After Hours', art: '/art/dusk', source: 'airplay', known: true, mapped: true, drops: 2 },
  { key: 'b', title: 'Night Signal', artist: 'Someone New', album: null, art: null, source: 'pc', known: false, mapped: false, drops: 0 },
  { key: 'c', title: 'Slow Burn', artist: 'Harbour Lights', album: 'Paper Boats', art: '/art/white', source: 'airplay', known: true, mapped: false, drops: 1 },
  { key: 'd', title: 'A Very Long Song Title That Goes On and On Because Streaming Services Allow It (Extended Club Mix, Remastered 2026)', artist: 'The Artist Formerly Known As A Rather Long Name', album: 'The Complete Collection, Volume Two', art: '/art/bright', source: 'pc', known: false, mapped: false, drops: 0 },
];
// Generated sample artwork (SVG, so nothing is copied from anywhere): dark, near-white and bright.
const ARTWORK = {
  dark: ['#14102a', '#2b1b5e', '#0b3b5a', '#ff4fa3'],
  white: ['#fbfaf5', '#f1ede2', '#ffffff', '#e9e4d6'],
  bright: ['#ff5e3a', '#ffd23f', '#3ee6ff', '#b967ff'],
};
// The cover the design was drawn with: a warm evening over water.
const DUSK = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="400" height="400"><rect width="100" height="100" fill="#7a2440"/><circle cx="50" cy="52" r="27" fill="#ffb25e"/><path d="M0 58Q25 46 50 58T100 58V100H0z" fill="#c65a26"/><path d="M0 74Q25 62 50 74T100 74V100H0z" fill="#1c6f70"/><path d="M0 88Q25 79 50 88T100 88V100H0z" fill="#123f45"/></svg>';
const artSvg = (id) => {
  if (id === 'dusk') return DUSK;
  const [a, b, c, d] = ARTWORK[id];
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 400" width="400" height="400"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient></defs><rect width="400" height="400" fill="url(#g)"/><circle cx="120" cy="130" r="150" fill="${c}" opacity="0.55"/><circle cx="300" cy="290" r="120" fill="${d}" opacity="0.7"/><rect x="40" y="300" width="200" height="14" rx="7" fill="${c}" opacity="0.8"/></svg>`;
};
// Made-up lines (nobody's song): timed for the first song, words only for the third, none for the others.
const LINES = ['Streetlights fold into the river', 'We were counting every train', 'Paper maps and borrowed jackets', 'Drawing circles in the rain', '', 'Hold the morning by the handle', 'Let the kettle sing it slow', 'Every window is a lantern', 'Every lantern says hello'];
// Made-up Punjabi and Hindi lines, for the letters and for "unconfirmed timing".
const INDIC_LINES = ['ਸ਼ਹਿਰ ਦੀਆਂ ਬੱਤੀਆਂ ਜਗਦੀਆਂ', 'ਮੈਂ ਗਿਣਦਾ ਰਿਹਾ ਹਰ ਗੱਡੀ', 'ਕਾਗਜ਼ ਦੇ ਨਕਸ਼ੇ ਤੇ ਉਧਾਰੇ ਕੋਟ', 'ਬਾਰਿਸ਼ ਵਿੱਚ ਗੋਲ ਘੇਰੇ', 'सुबह को हाथ से थामो', 'हर खिड़की एक दीया है', 'हर दीया कुछ कहता है'];
const lyricsOf = (key, on, useUnconfirmed) => {
  if (!on) return { key, status: 'off', lines: [], plain: [] };
  if (key === 'a') return { key, status: 'timed', lines: Array.from({ length: 27 }, (_, i) => ({ at: 8 + i * 3.2 + Math.floor((i + 4) / LINES.length) * 5, text: LINES[i % LINES.length] })), plain: [] };
  if (key === 'b') return { key, status: 'plain', lines: [], plain: INDIC_LINES, unconfirmed: INDIC_LINES.map((text, i) => ({ at: 2 + i * 3.2, text })), useUnconfirmed: Boolean(useUnconfirmed) };
  if (key === 'c') return { key, status: 'plain', lines: [], plain: [...LINES, '', ...LINES] };
  return { key, status: 'none', lines: [], plain: [] };
};
const FLASH_PERIOD = 0.25; // 4 flashes a second, never faster
const BPM = 128;
const CYCLE = [['groove', 16], ['build', 8], ['drop', 8], ['calm', 8]]; // beats
const CYCLE_BEATS = CYCLE.reduce((sum, [, beats]) => sum + beats, 0);

const hex = (value) => [1, 3, 5].map((i) => parseInt(value.slice(i, i + 2), 16));

const DELAY_RANGE = { min: 0.5, max: 3 };
const PER_METRE = [30, 60, 96, 144];
const METRES = [1, 2, 3, 4, 5];

// SONG=3 pins the long title. DELAY=off leaves `state.delay` out, as a server without Delayed mode does. DELAY=problem sets a problem text.
export function startFakeServer({ port = Number(process.env.PORT) || 4190, count: realCount = Number(process.env.LEDS) || 60, esp: espStart = process.env.ESP !== 'off', forcePhone = process.env.PHONE === '1', delayMode = process.env.DELAY ?? 'on' } = {}) {
  const settings = { theme: 'auto', brightness: 0.8, energy: 0.6, strobeMode: 'full', strobeShape: 'auto', strobePower: 1, autoStrobe: true, effect: 'auto', strobePattern: 'auto', strobeSteps: 'x...x...x...x...' };
  let esp = espStart;
  const delay = { on: false, seconds: 1.5 };
  // The real strip's count while the (pretend) ESP32 is connected, else the preview strip chosen on the page.
  const preview = { perMetre: 30, metres: 1 };
  const world = { teachSongs: false, lyrics: true, useUnconfirmed: false, lyricsScript: 'any', lyricsShift: 0, songShift: 0, lyricsFallback: true, coverSource: 'youtube', systemSliders: {}, system: 'auto', remembered: false, genre: true, powerLimit: 0, segments: [], timing: { live: 0, delayed: 0 }, sync: { on: false, id: 0, start: 0, periodMs: 500, flashMs: 60, durationMs: 20_000 }, output: true, ledType: null, phone: false, strobe: false, blackout: false, burstUntil: 0, dropUntil: 0, forcedDrop: false, tapUntil: 0, tapBpm: null };
  const started = Date.now();
  let count = realCount;
  const segmentsInfo = (ledCount) => ({ list: world.segments, ledCount, showCount: world.segments.length ? world.segments.reduce((sum, s) => sum + s.length, 0) : ledCount, fits: true, read: world.segmentsRead ?? { busy: false, at: 0, source: '', skipped: [], error: '' } });
  const syncCount = () => { count = esp ? realCount : preview.perMetre * preview.metres; };
  syncCount();
  // Guided setup: the real checklist over pretend facts. MIC=denied shows the Windows microphone problem; SCAN=none finds nothing.
  const wizard = { done: process.env.SETUP_DONE === '1', answered: [], speakerKind: '', mic: process.env.MIC === 'denied' ? 'denied' : 'allowed', scan: { running: false, found: [] }, airplay: false };
  const setupInfo = (isPhone) => {
    const st = state();
    const items = buildChecklist({
      wled: st.wled, audio: st.audio, delay: st.delay ?? { on: false }, power: st.power, genre: st.genre, timing: st.timing, previewStrip: st.previewStrip,
      speakers: { cable: true, list: [] }, airplay: { on: wizard.airplay, name: 'Light show', status: wizard.airplay ? 'ready' : 'off', exe: 'C:/uxplay/uxplay.exe' },
      phone: isPhone ? null : phoneInfo(), mic: wizard.mic, setup: wizard, scan: wizard.scan, local: !isPhone,
    });
    return { done: wizard.done, first: process.env.FIRST === '1' && !wizard.done, remaining: remaining(items), problems: items.filter((i) => i.status === 'problem').length, mic: wizard.mic, scan: isPhone ? { running: false, found: [] } : wizard.scan, items };
  };
  const pushSetup = () => { for (const ws of clients) if (ws.readyState === 1) ws.send(JSON.stringify({ type: 'setup', setup: setupInfo(ws.isPhone) })); };
  const phoneInfo = () => ({ on: world.phone, url: 'http://192.168.1.20:4100', pinRequired: world.pinRequired === true, ...(world.pinRequired ? { pin: '4821' } : { link: 'http://192.168.1.20:4100/?k=0123456789abcdef0123456789abcdef' }) });
  const watchers = new Set();
  const clients = new Set();

  async function serveFile(req, res) {
    const path = new URL(req.url, 'http://x').pathname;
    const art = /^\/art\/(dusk|dark|white|bright)$/.exec(path);
    if (art && process.env.COVER) {
      res.writeHead(200, { 'content-type': 'image/png' }); // a real picture to try, given by its path
      return res.end(readFileSync(process.env.COVER));
    }
    if (art) {
      res.writeHead(200, { 'content-type': 'image/svg+xml' });
      return res.end(artSvg(art[1]));
    }
    if (path === '/demo.wav') {
      res.writeHead(200, { 'content-type': 'audio/wav' });
      return res.end(makeWav());
    }
    const file = normalize(join(ROOT, path === '/' ? 'index.html' : path));
    if (!file.startsWith(ROOT) || /^\/(dev|tests)\//.test(path)) {
      res.writeHead(404);
      return res.end();
    }
    try {
      const body = await readFile(file);
      res.writeHead(200, {
        'content-type': TYPES[extname(file)] ?? 'application/octet-stream',
        'content-security-policy': "default-src 'self'; connect-src 'self' ws: wss:; media-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; object-src 'none'; base-uri 'none'",
      });
      res.end(body);
    } catch {
      res.writeHead(404);
      res.end();
    }
  }

  const server = http.createServer(serveFile);
  const wss = new WebSocketServer({ noServer: true });
  server.on('upgrade', (req, socket, head) => {
    if (new URL(req.url, 'http://x').pathname !== '/live') return socket.destroy();
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
  });

  const now = () => (Date.now() - started) / 1000;
  // A pretend media player: 90 s songs, SONG=n keeps one song on repeat, NOSEEK=1 plays like a player that cannot seek.
  const player = { index: Number(process.env.SONG) || 0, base: 0, ref: 0, playing: true, seekable: process.env.NOSEEK !== '1' };
  function playerPosition() {
    let position = player.playing ? player.base + now() - player.ref : player.base;
    if (position >= 90) {
      if (process.env.SONG === undefined) player.index = (player.index + 1) % SONGS.length;
      position %= 90;
      Object.assign(player, { base: position, ref: now() });
    }
    return position;
  }
  function playerMedia({ action, seconds }) {
    const position = playerPosition();
    const to = (pos) => Object.assign(player, { base: Math.min(Math.max(pos, 0), 90), ref: now() });
    if (action === 'toggle') { to(position); player.playing = !player.playing; }
    else if (action === 'next') { player.index = (player.index + 1) % SONGS.length; to(0); }
    else if (action === 'back') {
      if (position > 3 && player.seekable) to(0);
      else { player.index = (player.index + SONGS.length - 1) % SONGS.length; to(0); }
    } else if (action === 'seek' && player.seekable && Number.isFinite(seconds)) to(seconds);
  }
  const bpm = () => (world.tapBpm && now() < world.tapUntil ? world.tapBpm : BPM);

  function timeline(t) {
    const beat = (t * bpm()) / 60;
    let position = beat % CYCLE_BEATS;
    let moment = 'groove';
    let build = 0;
    for (const [name, beats] of CYCLE) {
      if (position < beats) {
        moment = name;
        build = name === 'build' ? position / beats : 0;
        break;
      }
      position -= beats;
    }
    if (t < world.dropUntil) moment = 'drop';
    return { beat, moment, build, cycle: Math.floor(beat / CYCLE_BEATS) };
  }

  const strobeOn = (t) => t % FLASH_PERIOD < FLASH_PERIOD * 0.4;

  function planned(t) {
    const { beat, moment } = timeline(t);
    const colors = (THEMES.find((theme) => theme.id === settings.theme && theme.id !== 'auto') ?? THEMES.find((theme) => theme.id === 'sunset')).colors.map(hex);
    const out = new Uint8Array(1 + count * 3);
    out[0] = 1;
    const pulse = (1 - (beat % 1)) ** 3;
    const flashing = settings.strobeMode !== 'off' && ((moment === 'drop' && settings.autoStrobe) || world.strobe) && strobeOn(t);
    for (let i = 0; i < count; i++) {
      let level = settings.brightness;
      let color = colors[Math.floor(i / 8 + t * (moment === 'build' ? 3 : 0.6)) % colors.length];
      level *= moment === 'calm' ? 0.35 : 0.45 + 0.55 * pulse * (0.5 + settings.energy);
      level *= 0.65 + 0.35 * Math.sin(i * 0.4 - t * 2) ** 2;
      if (flashing) { color = [255, 255, 255]; level = settings.strobePower; }
      if (t < world.burstUntil) { color = colors[i % colors.length]; level = 1; }
      if (world.blackout) level = 0;
      for (let k = 0; k < 3; k++) out[1 + i * 3 + k] = Math.max(0, Math.min(255, Math.round(color[k] * level)));
    }
    return out;
  }

  function derived(frame, view) {
    const out = Uint8Array.from(frame);
    out[0] = view;
    let milliamps = 0;
    for (let i = 1; i < out.length; i++) {
      if (view === 2 && world.ledType === 'ws2812b') out[i] = Math.round((out[i] / 255) ** 1.1 * 255);
      milliamps += (out[i] / 255) * 20;
    }
    const limited = Math.max(0, 1 - 850 / Math.max(1, milliamps));
    if (limited > 0) for (let i = 1; i < out.length; i++) out[i] = Math.round(out[i] * (1 - limited));
    return { out, milliamps: Math.min(850, milliamps), limited };
  }

  let lastLimited = { milliamps: 0, limited: 0 };
  let lastDropCycle = -1;

  function broadcastFrames() {
    const t = now();
    const frame = planned(t);
    const sim = derived(frame, 2);
    lastLimited = sim;
    for (const ws of clients) {
      if (ws.readyState !== 1) continue;
      const { views, fps } = ws.preview;
      if (!fps || t - (ws.sentAt ?? 0) < 0.9 / fps) continue;
      ws.sentAt = t;
      if (views.includes(1)) ws.send(frame);
      if (views.includes(2)) ws.send(sim.out);
    }
  }

  function broadcastEsp() {
    if (watchers.size === 0) return;
    const real = derived(planned(now()), 3).out;
    for (const ws of watchers) if (ws.readyState === 1) ws.send(real);
  }

  function delayState() {
    if (delayMode === 'off') return undefined;
    const problem = delayMode === 'problem' && delay.on ? 'CABLE Input was not found. Install VB-CABLE, then restart the show.' : '';
    const working = delay.on && !problem;
    return {
      on: delay.on, seconds: delay.seconds, ready: !problem, active: working && now() > 1 ? delay.seconds : 0,
      input: working ? 'CABLE Output (VB-Audio Virtual Cable)' : '', output: working ? 'Speakers (Realtek)' : '', problem,
    };
  }

  function systemState() {
    const by = world.system === 'auto' ? (world.remembered ? 'remembered' : 'auto') : world.remembered ? 'remembered' : 'you';
    const active = world.system === 'auto' ? 'drums' : world.system;
    return {
      choice: by === 'auto' ? 'auto' : active, active, by, reason: 'bhangra with strong drums', remembered: world.remembered, canRemember: true,
    };
  }

  function state() {
    const t = now();
    const { beat, moment, build } = timeline(t);
    const songAge = playerPosition();
    const song = SONGS[player.index % SONGS.length];
    const strobing = (moment === 'drop' && settings.autoStrobe && settings.strobeMode !== 'off') || world.strobe;
    return {
      type: 'state',
      bpm: bpm(), confidence: 0.9, locked: !world.tapBpm || t > world.tapUntil, beat, moment, build,
      levels: { bass: Math.random(), low: Math.random(), mid: Math.random(), high: Math.random(), air: Math.random() },
      effect: moment === 'drop' ? 'strobe' : settings.effect === 'auto' ? 'pulse' : settings.effect,
      strobing,
      covers: { source: world.coverSource },
      song: { ...song, ...(song.art && world.coverSource !== 'player' && { cover: world.coverSource === 'coverart' ? { source: 'coverart', link: 'https://musicbrainz.org/' } : { source: 'itunes', link: 'https://music.apple.com/' } }), playing: player.playing, position: songAge, elapsed: songAge, duration: 90, seekable: player.seekable, canNext: true, canPrev: true },
      refining: songAge < 4 && t > 90,
      previewStrip: { ...preview, count, real: esp },
      segments: segmentsInfo(count),
      wled: { connected: esp, host: '192.168.1.50', name: 'WLED-desk', version: '16.0.1', count, typeId: 'ws2812b', brightness: 128, maxMilliamps: 850, milliampsPerLed: 20, live: world.output, fps: 38, signal: 70, milliamps: lastLimited.milliamps, output: world.output },
      sim: { typeId: world.ledType ?? 'ws2812b', following: world.ledType === null, milliamps: lastLimited.milliamps, limited: lastLimited.limited, fps: 40, count },
      power: { limit: world.powerLimit ?? 0, device: 850 },
      system: systemState(),
      genre: { on: world.genre },
      lyrics: { on: world.lyrics, fallback: world.lyricsFallback, script: world.lyricsScript, shift: world.lyricsShift },
      teachSongs: world.teachSongs,
      delay: delayState(), volume: { level: world.volume ?? 100, ready: true },
      timing: { ...world.timing, mode: delay.on ? 'delayed' : 'live' },
      syncCheck: { ...world.sync, on: world.sync.on && Date.now() < world.sync.start + world.sync.durationMs },
      audio: { ok: true, device: 'Speakers (Realtek)', message: '' },
      rate: 48000,
      phone: phoneInfo(),
    };
  }

  function sendAll(message) {
    const text = JSON.stringify(message);
    for (const ws of clients) if (ws.readyState === 1) ws.send(text);
  }

  const lyricsMessage = () => JSON.stringify({ type: 'lyrics', ...lyricsOf(SONGS[player.index % SONGS.length].key, world.lyrics, world.useUnconfirmed), shift: world.songShift });
  let lyricsFor = null;
  function sendLyrics() {
    lyricsFor = player.index;
    for (const ws of clients) if (ws.readyState === 1) ws.send(lyricsMessage());
  }

  function triggerDrop() {
    world.dropUntil = now() + 2;
    sendAll({ type: 'event', event: { type: 'drop', time: now(), strength: 1 } });
  }

  wss.on('connection', (ws, req) => {
    const isPhone = forcePhone || !['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress);
    ws.isPhone = isPhone;
    ws.preview = { views: [1, 2, 3, 4], fps: 40 };
    clients.add(ws);
    ws.send(JSON.stringify({ type: 'hello', settings, themes: THEMES, presets: LOOKS, systems: SYSTEMS, auto: AUTO, systemSliders: world.systemSliders, teachSongs: world.teachSongs, version: VERSION, previewStrip: { ...preview, count, real: esp }, segments: segmentsInfo(count), defaults: { show: { theme: 'auto', brightness: 0.8, energy: 0.6, strobeMode: 'full', strobePower: 1, autoStrobe: true, effect: 'auto', strobePattern: 'auto', strobeShape: 'auto', strobeSteps: 'x...x...x...x...' }, sensitivity: 0.5, teachSongs: false, delay: { on: false, seconds: 1.5 }, timing: { live: 0, delayed: 0 }, powerLimit: 0 }, timingRange: { min: -300, max: 300 }, effects: EFFECTS, strobeShapes: [{ id: 'auto', name: 'Auto' }, { id: 'full', name: 'Whole strip' }, { id: 'split', name: 'Halves' }, { id: 'segments', name: 'Segments' }, { id: 'centre', name: 'Centre out' }, { id: 'random', name: 'Random segment' }], strobePatterns: PATTERNS, log: ['21:04:02 ESP32 connected', '21:04:10 Genre lookup: bhangra', '21:04:12 Song changed: Midnight Drive'], phone: isPhone ? { on: world.phone } : phoneInfo(), setup: setupInfo(isPhone), isPhone }));
    ws.send(lyricsMessage());
    ws.on('message', (data) => {
      let message;
      try { message = JSON.parse(data.toString()); } catch { return; }
      switch (message.type) {
        case 'set':
          Object.assign(settings, message.settings);
          sendAll({ type: 'settings', settings });
          break;
        case 'pad':
          if (message.pad === 'strobe') world.strobe = Boolean(message.on);
          else if (message.pad === 'blackout') world.blackout = Boolean(message.on);
          else if (message.pad === 'burst' && message.on) world.burstUntil = now() + 0.6;
          else if (message.pad === 'drop' && message.on) triggerDrop();
          break;
        case 'tap': world.tapBpm = 120 + Math.round(Math.random() * 20); world.tapUntil = now() + 60; break;
        case 'media': playerMedia(message); break;
        case 'notDrop': world.dropUntil = 0; break;
        case 'previewStrip':
          if (PER_METRE.includes(message.perMetre) && METRES.includes(message.metres)) Object.assign(preview, { perMetre: message.perMetre, metres: message.metres });
          syncCount();
          break;
        case 'sim': world.ledType = message.typeId; break;
        case 'setupScan':
          wizard.scan = { running: true, found: [] };
          setTimeout(() => { wizard.scan = { running: false, found: process.env.SCAN === 'none' ? [] : [{ host: '192.168.1.50', name: 'WLED', count: 30 }, { host: '192.168.1.52', name: 'WLED-desk', count: 60 }] }; pushSetup(); }, 1500);
          break;
        case 'setupRecheck': wizard.mic = process.env.MIC === 'denied' && !wizard.fixed ? 'denied' : 'allowed'; wizard.fixed = true; break;
        case 'setupUse': esp = true; syncCount(); break;
        case 'setupAnswer': if (!wizard.answered.includes(message.id)) wizard.answered.push(message.id); break;
        case 'setupSpeaker':
          wizard.speakerKind = message.kind; if (!wizard.answered.includes('speakers')) wizard.answered.push('speakers');
          delay.on = true; world.timing.delayed = SPEAKER_KINDS[message.kind]?.ms ?? 0;
          break;
        case 'setupDone': wizard.done = message.on === true; break;
        case 'airplay': wizard.airplay = message.on === true; break;
        case 'output': world.output = Boolean(message.on); break;
        case 'watch': if (message.on) watchers.add(ws); else watchers.delete(ws); break;
        case 'phone': world.phone = Boolean(message.on); break;
        case 'phonePin': world.pinRequired = message.on === true; break;
        case 'system':
          world.system = message.id;
          if (message.id === 'auto' || world.remembered) world.remembered = false;
          break;
        case 'remember': world.remembered = Boolean(message.on); if (!message.on) world.system = 'auto'; break;
        case 'teachSongs': world.teachSongs = message.on === true; break;
        case 'slider': {
          const list = message.system === 'auto' ? AUTO.sliders : SYSTEMS.find(({ id }) => id === message.system)?.sliders;
          const spec = list?.find(({ id }) => id === message.id);
          if (!spec || !Number.isFinite(message.value)) break;
          world.systemSliders[message.system] = { ...world.systemSliders[message.system], [message.id]: Math.min(spec.max, Math.max(spec.min, message.value)) };
          sendAll({ type: 'sliders', systemSliders: world.systemSliders });
          break;
        }
        case 'preview': ws.preview = { views: message.views, fps: message.fps }; break;
        case 'lyricsShift':
          if (message.scope === 'all') world.lyricsShift = message.ms;
          else { world.songShift = message.ms; sendLyrics(); }
          break;
        case 'lyricsTiming': world.useUnconfirmed = Boolean(message.on); sendLyrics(); break;
        case 'coverSource': world.coverSource = message.source; break;
        case 'lyricsFallback': world.lyricsFallback = Boolean(message.on); break;
        case 'lyricsScript': world.lyricsScript = message.script; break;
        case 'lyricsLookup': world.lyrics = Boolean(message.on); sendLyrics(); break;
        case 'genreLookup': world.genre = Boolean(message.on); break;
        case 'segmentsRead':
          world.segments = [{ name: 'Left wall', place: '', start: 0, length: 20, reverse: false }, { name: '', place: '', start: 20, length: 25, reverse: true }];
          world.segmentsRead = { busy: false, at: Date.now(), source: 'segments', skipped: ['Segment at LED 10: overlaps one already taken'], error: '' };
          break;
        case 'segments': if (Array.isArray(message.list)) world.segments = message.list; break;
        case 'powerLimit': world.powerLimit = Number(message.milliamps) || 0; break;
        case 'timing': world.timing[message.mode] = message.ms; break;
        case 'syncCheck': Object.assign(world.sync, { on: message.on, id: world.sync.id + (message.on ? 1 : 0), start: Date.now() + 600 }); break;
        case 'ping': ws.send(JSON.stringify({ type: 'pong', t: message.t, server: Date.now() })); break;
        case 'volume': world.volume = message.level; break;
        case 'delay':
          if (delayMode === 'off') break;
          delay.on = Boolean(message.on);
          delay.seconds = Math.min(DELAY_RANGE.max, Math.max(DELAY_RANGE.min, Math.round((Number(message.seconds) || 1.5) * 10) / 10));
          break;
      }
    });
    ws.on('close', () => { clients.delete(ws); watchers.delete(ws); });
  });

  const timers = [
    setInterval(broadcastFrames, 25),
    setInterval(pushSetup, 500),
    setInterval(broadcastEsp, 80),
    setInterval(() => {
      sendAll(state());
      if (lyricsFor !== player.index) sendLyrics();
      const { cycle, moment } = timeline(now());
      if (moment === 'drop' && cycle !== lastDropCycle && now() >= world.dropUntil) {
        lastDropCycle = cycle;
        sendAll({ type: 'event', event: { type: 'drop', time: now(), strength: 0.9 } });
      }
    }, 100),
  ];

  return new Promise((resolve) => {
    server.listen(port, () => resolve({
      port: server.address().port,
      settings,
      close: () => {
        timers.forEach(clearInterval);
        for (const ws of clients) ws.terminate();
        server.close();
      },
    }));
  });
}

function makeWav() {
  const rate = 8000;
  const samples = rate;
  const buffer = Buffer.alloc(44 + samples * 2);
  buffer.write('RIFF', 0); buffer.writeUInt32LE(36 + samples * 2, 4); buffer.write('WAVEfmt ', 8);
  buffer.writeUInt32LE(16, 16); buffer.writeUInt16LE(1, 20); buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(rate, 24); buffer.writeUInt32LE(rate * 2, 28); buffer.writeUInt16LE(2, 32); buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36); buffer.writeUInt32LE(samples * 2, 40);
  for (let i = 0; i < samples; i++) buffer.writeInt16LE(Math.round(Math.sin(i * 0.12) * 3000 * (1 - i / samples)), 44 + i * 2);
  return buffer;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  startFakeServer().then(({ port }) => console.log(`Fake light show server: http://127.0.0.1:${port}/`));
}
