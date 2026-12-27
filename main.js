import { spawn } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createApp } from './modules/server/index.js';
import { openTray, wantsTray } from './modules/server/tray.js';

const root = dirname(fileURLToPath(import.meta.url));
const openBrowser = !process.argv.includes('--no-open');
const portFlag = process.argv.indexOf('--port');
const port = portFlag > 0 ? Number(process.argv[portFlag + 1]) : undefined;
const log = (message) => console.log(`  ${message}`);

async function load(name) {
  try {
    return await import(pathToFileURL(join(root, 'modules', name, 'index.js')).href);
  } catch (err) {
    log(`The ${name} module could not load: ${err.message}`);
    return null;
  }
}

const [listen, show, leds, wled, audio, songs, refine, pick, genre, airplay, lyrics, covers] = await Promise.all(
  ['listen', 'show', 'leds', 'wled', 'audio', 'songs', 'refine', 'pick', 'genre', 'airplay', 'lyrics', 'covers'].map(load),
);
if (!listen || !show || !leds) {
  console.error('The light show cannot start without its listen, show and leds modules.');
  process.exit(1);
}

const app = createApp({
  port,
  dataDir: process.env.SHOW_DATA ?? join(root, 'data'),
  guestPort: 4048,
  log,
  modules: {
    Analyser: listen.Analyser,
    makeTrack: listen.makeTrack,
    Show: show.Show,
    FlashLimiter: show.FlashLimiter,
    FLASH_LIMITS: show.FLASH_LIMITS,
    leds,
    refine,
    WledDevice: wled?.WledDevice,
    AudioCapture: audio?.AudioCapture,
    NowPlaying: songs?.NowPlaying,
    NowSource: songs?.NowSource,
    SongMemory: songs?.SongMemory,
    Picker: pick?.Picker,
    autoConfig: pick?.AUTO_CONFIG,
    GenreLookup: genre?.GenreLookup,
    AirPlay: airplay?.AirPlay,
    LyricsLookup: lyrics?.LyricsLookup,
    CoverLookup: covers?.CoverLookup,
  },
});

let url;
try {
  url = await app.start();
} catch (err) {
  if (err.code === 'EADDRINUSE') {
    console.error(`Port ${app.port ?? port ?? app.store.data.port} is already in use. The light show may already be running: open http://127.0.0.1:${port ?? app.store.data.port}, or close the other copy and try again.`);
  } else {
    console.error(`The light show could not start: ${err.message}`);
  }
  process.exit(1);
}

console.log(`\n  Light show is running at ${url}  (press Ctrl+C to stop)\n`);
if (openBrowser) {
  spawn('rundll32', ['url.dll,FileProtocolHandler', url], { detached: true, stdio: 'ignore' }).unref();
}
if (wantsTray()) openTray({ root, port: Number(new URL(url).port), log });

let stopping = false;
async function shutdown() {
  if (stopping) return;
  stopping = true;
  await Promise.race([app.stop().catch(() => {}), new Promise((resolve) => setTimeout(resolve, 2000))]);
  process.exit(0);
}
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK']) process.on(signal, shutdown);
process.on('uncaughtException', (err) => log(`Unexpected error: ${err.message}`));
process.on('unhandledRejection', (err) => log(`Unexpected error: ${err?.message ?? err}`));
