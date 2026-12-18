// Development stand-in for the real server: serves this folder and speaks the /live contract with moving data.
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const TYPES = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };

const THEMES = [
  { id: 'neon', name: 'Neon', colors: ['#ff2bd6', '#2bd4ff', '#7a2bff'] },
  { id: 'sunset', name: 'Sunset', colors: ['#ff5e3a', '#ffb347', '#ff2e63'] },
  { id: 'ocean', name: 'Ocean', colors: ['#0077ff', '#00d4c8', '#0a2a66'] },
  { id: 'forest', name: 'Forest', colors: ['#2ecc71', '#b8e986', '#0b6e4f'] },
  { id: 'ice', name: 'Ice', colors: ['#e8f4ff', '#8fd3ff', '#5b8cff'] },
];
const LOOKS = [
  { id: 'party', name: 'Party', settings: { theme: 'neon', brightness: 0.9, energy: 0.9, strobeMode: 'full', autoStrobe: true } },
  { id: 'chill', name: 'Chill', settings: { theme: 'ocean', brightness: 0.5, energy: 0.2, strobeMode: 'off', autoStrobe: false } },
  { id: 'movie', name: 'Movie', settings: { theme: 'sunset', brightness: 0.25, energy: 0.1, strobeMode: 'off', autoStrobe: false } },
];
const EFFECTS = ['auto', 'pulse', 'chase', 'sparkle', 'wash'];
const SONGS = [
  { key: 'a', title: 'Midnight Run', artist: 'Kite & Lantern', known: true, mapped: true, drops: 2 },
  { key: 'b', title: 'Untitled <b>draft</b>', artist: 'Someone New', known: false, mapped: false, drops: 0 },
  { key: 'c', title: 'Slow Burn', artist: 'Harbour Lights', known: true, mapped: false, drops: 1 },
];
const FLASH_PERIOD = 0.25; // 4 flashes a second, never faster
const BPM = 128;
const CYCLE = [['groove', 16], ['build', 8], ['drop', 8], ['calm', 8]]; // beats
const CYCLE_BEATS = CYCLE.reduce((sum, [, beats]) => sum + beats, 0);

const hex = (value) => [1, 3, 5].map((i) => parseInt(value.slice(i, i + 2), 16));

export function startFakeServer({ port = 4190, count = Number(process.env.LEDS) || 60, forcePhone = process.env.PHONE === '1' } = {}) {
  const settings = { theme: 'neon', brightness: 0.8, energy: 0.6, strobeMode: 'full', strobePower: 1, autoStrobe: true, effect: 'auto', strobePattern: 'auto', strobeSteps: 'x...x...x...x...' };
  const world = { output: true, ledType: null, phone: false, strobe: false, blackout: false, burstUntil: 0, dropUntil: 0, forcedDrop: false, tapUntil: 0, tapBpm: null };
  const started = Date.now();
  const phoneInfo = () => ({ on: world.phone, url: 'http://192.168.1.20:4100', pin: '4821' });
  const watchers = new Set();
  const clients = new Set();

  async function serveFile(req, res) {
    const path = new URL(req.url, 'http://x').pathname;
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
    if (req.url !== '/live') return socket.destroy();
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
  });

  const now = () => (Date.now() - started) / 1000;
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
    const colors = THEMES.find((theme) => theme.id === settings.theme).colors.map(hex);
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
      ws.send(frame);
      ws.send(sim.out);
    }
  }

  function broadcastEsp() {
    if (watchers.size === 0) return;
    const real = derived(planned(now()), 3).out;
    for (const ws of watchers) if (ws.readyState === 1) ws.send(real);
  }

  function state() {
    const t = now();
    const { beat, moment, build } = timeline(t);
    const song = SONGS[Math.floor(t / 90) % SONGS.length];
    const songAge = t % 90;
    const strobing = (moment === 'drop' && settings.autoStrobe && settings.strobeMode !== 'off') || world.strobe;
    return {
      type: 'state',
      bpm: bpm(), confidence: 0.9, locked: !world.tapBpm || t > world.tapUntil, beat, moment, build,
      levels: { bass: Math.random(), low: Math.random(), mid: Math.random(), high: Math.random(), air: Math.random() },
      effect: moment === 'drop' ? 'strobe' : settings.effect === 'auto' ? 'pulse' : settings.effect,
      strobing,
      song: { ...song, playing: true, position: songAge, duration: 90 },
      refining: songAge < 4 && t > 90,
      wled: { connected: true, host: '192.168.1.50', name: 'WLED-desk', version: '16.0.1', count, typeId: 'ws2812b', brightness: 128, maxMilliamps: 850, milliampsPerLed: 20, live: world.output, fps: 38, signal: 70, milliamps: lastLimited.milliamps, output: world.output },
      sim: { typeId: world.ledType ?? 'ws2812b', following: world.ledType === null, milliamps: lastLimited.milliamps, limited: lastLimited.limited, fps: 40, count },
      power: { limit: world.powerLimit ?? 0, device: 850 },
      audio: { ok: true, device: 'Speakers (Realtek)', message: '' },
      rate: 48000,
      phone: phoneInfo(),
    };
  }

  function sendAll(message) {
    const text = JSON.stringify(message);
    for (const ws of clients) if (ws.readyState === 1) ws.send(text);
  }

  function triggerDrop() {
    world.dropUntil = now() + 2;
    sendAll({ type: 'event', event: { type: 'drop', time: now(), strength: 1 } });
  }

  wss.on('connection', (ws, req) => {
    const isPhone = forcePhone || !['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress);
    clients.add(ws);
    ws.send(JSON.stringify({ type: 'hello', settings, themes: THEMES, presets: LOOKS, systems: [{ id: 'concert', name: 'Concert', description: 'Slow flashes, big drops' }, { id: 'legacy', name: 'Legacy', description: 'Busy and colourful' }], effects: EFFECTS, strobePatterns: [{ id: 'auto', name: 'Auto' }, { id: 'beat', name: 'Every beat', steps: 'x...x...x...x...' }, { id: 'custom', name: 'My pattern' }], phone: isPhone ? { on: world.phone } : phoneInfo(), isPhone }));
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
        case 'notDrop': world.dropUntil = 0; break;
        case 'sim': world.ledType = message.typeId; break;
        case 'output': world.output = Boolean(message.on); break;
        case 'watch': if (message.on) watchers.add(ws); else watchers.delete(ws); break;
        case 'phone': world.phone = Boolean(message.on); break;
      }
    });
    ws.on('close', () => { clients.delete(ws); watchers.delete(ws); });
  });

  const timers = [
    setInterval(broadcastFrames, 25),
    setInterval(broadcastEsp, 80),
    setInterval(() => {
      sendAll(state());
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
