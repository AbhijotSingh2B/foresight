import { WebSocketServer } from 'ws';
import { TIMING_RANGE } from './lookahead.js';
import { clientAddress, hostAllowed, originMatchesHost } from './access.js';
import { MAX_MESSAGE_BYTES, parseMessage } from './messages.js';
import { setCoverSource } from './cover-setting.js';

const OPEN = 1;
const MAX_MESSAGES_PER_SECOND = 100;

const FULL_RATE = 40;

/** Whether this page should get this picture now. A page that never said what it shows (null) gets everything. */
export function previewDue(preview, view, now) {
  if (!preview) return true;
  if (preview.fps === 0 || !preview.views.has(view)) return false;
  if (preview.fps >= FULL_RATE) return true;
  // Half a frame early is close enough: otherwise 10 a second drifts down to 8.
  if (now - (preview.sentAt.get(view) ?? -Infinity) < 1000 / preview.fps - 500 / FULL_RATE) return false;
  preview.sentAt.set(view, now);
  return true;
}

/** Web socket clients: pages and phones. */
export class LiveHub {
  constructor({ loop, phone, ledTypes, guest = null, airplay = null, speakers = null, setup = null, services = null, eventLog = null, lyrics = null, covers = null, store = null, log = () => {}, maxClients = 16, maxRemoteClients = 12, maxBuffered = 65_536, stateEveryMs = 100, heartbeatMs = 10_000, version = 'unknown' }) {
    this.version = version;
    this.loop = loop;
    this.phone = phone;
    this.ledTypes = ledTypes;
    this.guest = guest;
    this.airplay = airplay;
    this.speakers = speakers;
    this.setup = setup;
    this.services = services;
    this.lyrics = lyrics;
    this.covers = covers;
    this.store = store;
    lyrics?.on('change', (now) => this.#broadcastJson({ type: 'lyrics', ...now }));
    setup?.on('change', () => this.#broadcastSetup());
    this.log = log;
    this.eventLog = eventLog;
    if (eventLog) eventLog.onLine = (line) => this.#broadcastJson({ type: 'log', line });
    this.maxClients = maxClients;
    this.maxRemoteClients = maxRemoteClients;
    this.maxBuffered = maxBuffered;
    this.clients = new Set();
    this.wss = new WebSocketServer({ noServer: true, maxPayload: MAX_MESSAGE_BYTES });
    loop.on('settings', (settings) => this.#broadcastJson({ type: 'settings', settings }));
    loop.on('sliders', (systemSliders) => this.#broadcastJson({ type: 'sliders', systemSliders }));
    loop.on('event', (event) => this.#broadcastJson({ type: 'event', event }));
    loop.on('frame', ({ planned, simulated }) => {
      this.#broadcastBinary(1, planned);
      this.#broadcastBinary(2, simulated);
    });
    loop.on('pixels', (rgb) => this.#broadcastBinary(3, rgb));
    guest?.on('frame', (rgb) => this.#broadcastBinary(4, rgb));
    this.stateTimer = setInterval(() => this.broadcastState(), stateEveryMs);
    this.heartbeat = setInterval(() => this.#heartbeat(), heartbeatMs);
  }

  /** page: false for the tray icon, which reads the state and leaves; it does not count as an open page. */
  attach(ws, { kind, address, page = true }) {
    const local = kind === 'loopback';
    // This PC and the phones are counted apart, so phones can never take the PC page's place.
    const sameSide = [...this.clients].filter((c) => c.local === local).length;
    if (sameSide >= (local ? this.maxClients : this.maxRemoteClients)) {
      ws.close(1013, 'Too many connections');
      return null;
    }
    const client = { ws, kind, address, local, page, watching: false, preview: null, alive: true, windowStart: 0, windowCount: 0 };
    this.clients.add(client);
    ws.on('message', (data, isBinary) => this.#onMessage(client, data, isBinary));
    ws.on('pong', () => {
      client.alive = true;
    });
    ws.on('error', () => {});
    ws.on('close', () => this.#release(client));
    this.#send(client, {
      type: 'hello',
      settings: this.loop.publicSettings(),
      themes: this.loop.themes,
      presets: this.loop.presets,
      systems: this.loop.systems,
      auto: this.loop.auto,
      systemSliders: this.loop.systemSliders,
      teachSongs: this.loop.store.data.teachSongs === true,
      previewStrip: this.loop.previewStripInfo(),
      segments: this.loop.segments.info(this.loop.count),
      defaults: this.loop.defaults,
      timingRange: TIMING_RANGE,
      version: this.version,
      effects: this.loop.effects,
      strobePatterns: this.loop.strobePatterns,
      strobeShapes: this.loop.strobeShapes,
      phone: this.phone.info(client.local),
      airplay: client.local ? this.airplay?.info() ?? null : null,
      speakers: client.local ? this.speakers?.info() ?? null : null,
      setup: this.setup?.info(client.local) ?? null,
      isPhone: !client.local,
      log: this.eventLog?.lines ?? [],
    });
    if (this.lyrics) this.#send(client, { type: 'lyrics', ...this.lyrics.current() });
    return client;
  }

  broadcastState() {
    const state = { ...this.loop.state(), ledfx: this.guest?.info() ?? { active: false, fps: 0, milliamps: 0 } };
    this.eventLog?.state(state);
    if (this.lyrics) {
      state.lyrics = { on: this.lyrics.enabled, fallback: this.lyrics.fallback, script: this.lyrics.script, shift: this.store?.data.lyricsShift ?? 0 };
      if (this.pageOpen) this.lyrics.song(state.song); // looked up only while a page is open to show them
    }
    if (this.covers) this.#addCover(state);
    const forLocal = JSON.stringify({ ...state, phone: this.phone.info(true), airplay: this.airplay?.info() ?? null, speakers: this.speakers?.info() ?? null });
    const forPhone = JSON.stringify({ ...state, phone: this.phone.info(false) });
    for (const client of this.clients) this.#sendIfFree(client, client.local ? forLocal : forPhone);
  }

  /** Puts the sharper cover in place of the player's, once there is one; until then the player's shows. */
  /** Whether a page is open; the tray icon's short visits do not count. */
  get pageOpen() {
    return [...this.clients].some((client) => client.page);
  }

  #addCover(state) {
    state.covers = { source: this.covers.source };
    if (this.pageOpen) this.covers.song(state.song);
    const cover = this.covers.current();
    if (cover && cover.key === state.song?.key) state.song = { ...state.song, art: cover.art, cover: { source: cover.source, link: cover.link } };
  }

  #broadcastSetup() {
    for (const client of this.clients) this.#send(client, { type: 'setup', setup: this.setup.info(client.local) });
  }

  dropPhones() {
    for (const client of this.clients) if (!client.local) client.ws.terminate();
  }

  close() {
    clearInterval(this.stateTimer);
    clearInterval(this.heartbeat);
    for (const client of this.clients) client.ws.terminate();
  }

  #release(client) {
    if (!this.clients.delete(client)) return;
    this.loop.releaseOwner(client);
    this.#updateWatch();
  }

  #updateWatch() {
    this.loop.setWatching([...this.clients].some((c) => c.watching));
  }

  #onMessage(client, data, isBinary) {
    if (isBinary) return;
    const now = Date.now();
    if (now - client.windowStart >= 1000) Object.assign(client, { windowStart: now, windowCount: 0 });
    if (++client.windowCount > MAX_MESSAGES_PER_SECOND) return;
    const msg = parseMessage(data, this.ledTypes);
    if (!msg) return;
    switch (msg.type) {
      case 'set': this.loop.updateSettings(msg.settings); break;
      case 'pad':
        this.loop.pad(client, msg.pad, msg.on);
        if (msg.on) this.eventLog?.add(`Pad ${msg.pad} pressed`);
        break;
      case 'tap':
        this.loop.tap();
        this.eventLog?.add('Tempo tapped');
        break;
      case 'notDrop':
        this.loop.notDrop();
        this.eventLog?.add("Marked: that wasn't a drop");
        break;
      case 'media':
        if (msg.action === 'cover') this.covers?.again();
        this.loop.media(msg.action, msg.seconds);
        break;
      case 'coverSource': if (client.local) this.#setCoverSource(msg.source); break;
      case 'sim': this.loop.setSim(msg.typeId); break;
      case 'previewStrip': this.loop.setPreviewStrip(msg.perMetre, msg.metres); break;
      case 'powerLimit': this.loop.setPowerLimit(msg.milliamps); break;
      case 'segments': if (client.local) this.loop.setSegments(msg.list); break;
      case 'segmentsRead': if (client.local) this.loop.readSegments(); break;
      case 'system': this.loop.system.choose(msg.id); break;
      case 'slider': this.loop.setSlider(msg.system, msg.id, msg.value); break;
      case 'teachSongs': this.loop.setTeachSongs(msg.on); break;
      case 'remember': this.loop.system.remember(msg.on); break;
      case 'genreLookup': if (client.local) this.loop.setGenreLookup(msg.on); break;
      case 'lyricsLookup': if (client.local) this.#setLyrics(msg.on); break;
      case 'lyricsFallback': if (client.local) this.#setLyricsFallback(msg.on); break;
      case 'lyricsScript': this.#setLyricsScript(msg.script); break;
      case 'lyricsShift': this.#shiftLyrics(msg.scope, msg.ms); break;
      case 'lyricsTiming': this.lyrics?.useUnconfirmed(msg.on); break;
      case 'preview': client.preview = { views: new Set(msg.views), fps: msg.fps, sentAt: new Map() }; break;
      case 'delay': if (client.local) this.loop.setDelay(msg.on, msg.seconds); break;
      case 'volume': this.loop.setVolume(msg.level); break;
      case 'timing': this.loop.setTiming(msg.mode, msg.ms); break;
      case 'syncCheck': if (client.local) this.loop.setSyncCheck(msg.on); break;
      case 'ping': this.#send(client, { type: 'pong', t: msg.t, server: Date.now() }); break;
      case 'airplay': if (client.local && this.airplay) this.airplay.setOn(msg.on); break;
      case 'speakers': if (client.local && this.speakers) this.speakers.set(msg.list); break;
      case 'speakerPreset': if (client.local && this.speakers) (msg.action === 'save' ? this.speakers.savePreset(msg.name) : this.speakers.forgetPreset(msg.name)); break;
      case 'setupScan': if (client.local) this.setup?.scan(); break;
      case 'setupRecheck': if (client.local) this.setup?.recheck(); break;
      case 'setupShortcuts': if (client.local) this.setup?.makeShortcuts(); break;
      case 'service': if (client.local) this.services?.act(msg.id, msg.action); break;
      case 'phonePin': if (client.local) this.phone.setPinRequired(msg.on); this.broadcastState(); break;
      case 'setupUse': if (client.local) this.setup?.useDevice(msg.host); break;
      case 'setupAnswer': this.setup?.answer(msg.id); break;
      case 'setupSpeaker': if (client.local) this.setup?.setSpeakerKind(msg.kind); break;
      case 'setupDone': this.setup?.setDone(msg.on); break;
      case 'output': this.loop.setOutput(msg.on); break;
      case 'reconnectDdp': if (client.local) this.loop.reconnectDdp(); break;
      case 'watch':
        client.watching = msg.on;
        this.#updateWatch();
        break;
      case 'phone':
        if (client.local) this.phone.set(msg.on).then(() => this.broadcastState(), (err) => this.log(`phone: ${err.message}`));
        break;
    }
  }

  #setLyrics(on) {
    if (!this.lyrics) return;
    this.lyrics.enabled = on;
    if (!this.store) return;
    this.store.data.lyricsLookup = on;
    this.store.save();
  }

  #setLyricsFallback(on) {
    if (!this.lyrics) return;
    this.lyrics.fallback = on;
    if (!this.store) return;
    this.store.data.lyricsFallback = on;
    this.store.save();
  }

  #setCoverSource(source) {
    if (!this.covers) return;
    setCoverSource(this.covers, this.store, source);
    this.broadcastState();
  }

  #setLyricsScript(script) {
    if (!this.lyrics) return;
    this.lyrics.script = script;
    if (!this.store) return;
    this.store.data.lyricsScript = script;
    this.store.save();
  }

  #shiftLyrics(scope, ms) {
    if (!this.lyrics) return;
    if (scope === 'song') this.lyrics.shiftSong(ms);
    else if (this.store) {
      this.store.data.lyricsShift = ms;
      this.store.save();
    }
  }

  #send(client, value) {
    if (client.ws.readyState !== OPEN) return;
    try {
      client.ws.send(JSON.stringify(value));
    } catch (err) {
      this.log(`socket: ${err.message}`);
    }
  }

  #sendIfFree(client, data, options) {
    if (client.ws.readyState !== OPEN || client.ws.bufferedAmount > this.maxBuffered) return;
    try {
      client.ws.send(data, options);
    } catch (err) {
      this.log(`socket: ${err.message}`);
    }
  }

  #broadcastJson(value) {
    for (const client of this.clients) this.#send(client, value);
  }

  #broadcastBinary(view, bytes) {
    const now = performance.now();
    let message = null;
    for (const client of this.clients) {
      if (!previewDue(client.preview, view, now)) continue;
      if (!message) {
        message = Buffer.allocUnsafe(bytes.length + 1);
        message[0] = view;
        message.set(bytes, 1);
      }
      this.#sendIfFree(client, message, { binary: true });
    }
  }

  #heartbeat() {
    for (const client of this.clients) {
      if (!client.alive) {
        client.ws.terminate();
        continue;
      }
      client.alive = false;
      try {
        client.ws.ping();
      } catch {
        client.ws.terminate();
      }
    }
  }
}

function reject(socket, status, reason) {
  socket.end(`HTTP/1.1 ${status} ${reason}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
}

/** The 'upgrade' listener for one http server: checks Host, Origin and session, then hands over to the hub. */
export function createUpgradeHandler({ kind, hosts, access, hub }) {
  return (req, socket, head) => {
    socket.on('error', () => {});
    let url;
    try {
      url = new URL(req.url, 'http://placeholder');
    } catch {
      return reject(socket, 400, 'Bad Request');
    }
    if (url.pathname !== '/live' || req.method !== 'GET') return reject(socket, 404, 'Not Found');
    const { host, origin } = req.headers;
    if (!hostAllowed(host, hosts())) return reject(socket, 421, 'Misdirected Request');
    // Browsers always send Origin; only local tools may leave it out.
    if (origin === undefined ? kind !== 'loopback' : !originMatchesHost(origin, host)) return reject(socket, 403, 'Forbidden');
    if (kind === 'lan' && !access.isAuthorised(req.headers.cookie)) return reject(socket, 401, 'Unauthorized');
    hub.wss.handleUpgrade(req, socket, head, (ws) => hub.attach(ws, { kind, address: clientAddress(req.socket), page: url.searchParams.get('as') !== 'tray' }));
  };
}
