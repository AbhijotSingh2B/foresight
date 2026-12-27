import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PhoneAccess, findLanAddress } from './access.js';
import { EventLog } from './event-log.js';
import { GuestStrip } from './guest-strip.js';
import { createHttpHandler, moduleRoots } from './http.js';
import { LiveHub, createUpgradeHandler } from './live.js';
import { Phone } from './phone.js';
import { SongRefiner } from './refinement.js';
import { Services } from './services.js';
import { Setup } from './setup.js';
import { writeShowMarker } from './show-marker.js';
import { takeRestartNote } from './restart-note.js';
import { loadStore } from './settings.js';
import { Speakers } from './speakers.js';
import { settled } from './settle.js';
import { ShowLoop } from './show-loop.js';
import { readVersion } from './version.js';
import { createDemoWav } from './wav.js';

export { ShowLoop } from './show-loop.js';
export { parseMessage } from './messages.js';

const here = dirname(fileURLToPath(import.meta.url));
const LOOPBACK_NAMES = ['127.0.0.1', 'localhost', '[::1]'];

function tryCreate(log, name, make) {
  try {
    return make();
  } catch (err) {
    log(`${name} is unavailable: ${err.message}`);
    return null;
  }
}

/**
 * modules: { Analyser, makeTrack, Show, leds, refine?, WledDevice?, AudioCapture?, NowPlaying?, SongMemory? }.
 * guestPort: local DDP port where another light program (LedFx) can draw on the visualiser; null for none.
 * Anything marked optional may be missing or fail to start without stopping the rest.
 */
export function createApp({ modules, dataDir, roots = moduleRoots(join(here, '..')), port, host = '127.0.0.1', restartDir, findAddress = findLanAddress, guestPort = null, log: print = () => {} }) {
  let eventLog = null;
  const log = (message) => {
    print(message);
    eventLog?.add(message);
  };
  const root = join(here, '..', '..');
  const version = readVersion(root);
  let removeMarker = () => {};
  const saveAll = () => {
    eventLog.flush();
    store.flush();
    memory?.flush?.();
  };
  const store = loadStore(join(dataDir, 'settings.json'), { log });
  const listenPort = () => port ?? store.data.port;
  let boundPort = null;
  const currentPort = () => boundPort ?? listenPort();

  const audio = modules.AudioCapture && tryCreate(log, 'Audio capture', () => new modules.AudioCapture());
  const pcPlaying = modules.NowPlaying && tryCreate(log, 'Now playing', () => new modules.NowPlaying());
  const airPlaying = modules.NowSource && modules.AirPlay && pcPlaying && tryCreate(log, 'AirPlay now playing', () => new modules.NowPlaying({ source: 'airplay', external: true }));
  const nowPlaying = airPlaying ? tryCreate(log, 'Now playing source', () => new modules.NowSource({ pc: pcPlaying, air: airPlaying })) ?? pcPlaying : pcPlaying;
  const memory = modules.SongMemory && tryCreate(log, 'Song memory', () => new modules.SongMemory(join(dataDir, 'songs.json')));
  const device = modules.WledDevice && tryCreate(log, 'LED device', () => new modules.WledDevice(store.data.device));
  const airplay = modules.AirPlay && tryCreate(log, 'AirPlay receiver', () => new modules.AirPlay(store.data.airplay));
  airplay?.on('log', (message) => log(message));
  if (airPlaying) {
    airplay?.on('now', (info) => airPlaying.feed(info));
    airplay?.on('art', (image) => airPlaying.setArt(image));
  }
  airplay?.on('status', (info) => {
    if (store.data.airplay.on !== info.on) {
      store.data.airplay.on = info.on;
      store.save();
    }
  });
  const refiner = modules.refine && memory ? new SongRefiner({ refine: modules.refine, memory, log }) : null;

  const genres = modules.GenreLookup && tryCreate(log, 'Genre lookup', () => new modules.GenreLookup({ file: join(dataDir, 'genres.json'), enabled: store.data.genreLookup }));
  genres?.on('problem', (message) => log(`Genre lookup: ${message}`));

  const lyrics = modules.LyricsLookup && tryCreate(log, 'Lyrics', () => new modules.LyricsLookup({ file: join(dataDir, 'lyrics.json'), enabled: store.data.lyricsLookup, fallback: store.data.lyricsFallback, script: store.data.lyricsScript, version }));
  lyrics?.on('problem', (message) => log(`Lyrics: ${message}`));

  const covers = modules.CoverLookup && tryCreate(log, 'Covers', () => new modules.CoverLookup({ dir: join(dataDir, 'covers'), source: store.data.coverSource, musicbrainz: genres, version }));
  covers?.on('problem', (message) => log(`Covers: ${message}`));

  const loop = new ShowLoop({
    Analyser: modules.Analyser, Show: modules.Show, leds: modules.leds, store, audio, device, nowPlaying, memory, refiner, Picker: modules.Picker, autoConfig: modules.autoConfig, FlashLimiter: modules.FlashLimiter, FLASH_LIMITS: modules.FLASH_LIMITS, genres, log,
  });

  const speakers = new Speakers({ store, audio, airplay, loop, log });

  eventLog = new EventLog({
    file: join(dataDir, 'event-log.txt'),
    version,
    settings: loop.publicSettings(),
    position: () => nowPlaying?.positionAt(Date.now()) ?? null,
  });
  loop.on('system', ({ active, by, reason }) => eventLog.add(`System ${active}, ${by === 'auto' ? `Auto: ${reason}` : by === 'you' ? 'picked by you' : 'remembered for this song'}`));
  loop.on('seek', ({ position }) => eventLog.add(`Seeked to ${Math.floor(position / 60)}:${String(Math.floor(position % 60)).padStart(2, '0')}`));
  loop.on('pick', (note) => eventLog.add(note));
  const logTiming = settled(({ mode, ms }) => eventLog.add(`Light timing ${mode} ${ms > 0 ? '+' : ''}${ms} ms`));
  loop.on('timing', (change) => logTiming(change.mode, change));
  loop.on('syncCheck', ({ on }) => eventLog.add(`Sync check ${on ? 'started' : 'stopped'}`));
  loop.on('delay', ({ on, seconds, problem }) => eventLog.add(`Delayed mode ${on ? `on, ${seconds} s` : 'off'}${problem ? `, problem: ${problem}` : ''}`));
  audio?.on('glitches', ({ seconds, underruns = 0, dropped = 0, deviceUnderflows = 0, inputOverflows = 0 }) => {
    const extra = [deviceUnderflows && `${deviceUnderflows} speaker buffer underflows`, inputOverflows && `${inputOverflows} capture overflows`].filter(Boolean);
    eventLog.add(`Delay audio: ${underruns} underruns, ${dropped} dropped in the last ${seconds} s${extra.length ? `, ${extra.join(', ')}` : ''}`);
  });
  loop.on('settings', (settings) => eventLog.settings(settings));
  loop.on('event', (event) => eventLog.event(event));

  const access = new PhoneAccess();
  access.pinRequired = store.data.phonePin === true;
  const pairPage = readFileSync(join(here, 'pair.html'), 'utf8');
  const demoWav = createDemoWav(modules.makeTrack);
  const loopbackHosts = () => new Set(LOOPBACK_NAMES.map((name) => `${name}:${currentPort()}`));

  let hub = null;
  let phone = null;

  function makeServer(kind, hosts) {
    const server = createServer(
      { maxHeaderSize: 8192 },
      createHttpHandler({ kind, hosts, roots, access, pairPage, demoWav, art: (hash) => nowPlaying?.artFor?.(hash) ?? covers?.artFor(hash) ?? null, log, onLockout: () => phone.set(false) }),
    );
    server.on('upgrade', createUpgradeHandler({ kind, hosts, access, hub }));
    return server;
  }

  phone = new Phone({
    access,
    port: currentPort,
    makeServer: (ip) => makeServer('lan', () => new Set([`${ip}:${currentPort()}`])),
    findAddress,
    onOff: () => hub.dropPhones(),
    store,
    log,
  });
  const guest = guestPort === null ? null : new GuestStrip({ Simulator: modules.leds.Simulator, settings: () => loop.stripSettings, port: guestPort, log });
  const services = new Services({ loop, audio, airplay, phone, covers, store, log });
  const setup = new Setup({ store, loop, device, speakers, airplay, phone, services, log });
  hub = new LiveHub({ loop, phone, guest, airplay, speakers, setup, services, ledTypes: modules.leds.LED_TYPES, eventLog, log, version, lyrics, covers, store });
  const server = makeServer('loopback', loopbackHosts);

  async function connectDevice() {
    if (!device) return;
    for (;;) {
      try {
        await device.connect();
        if (device.status?.host && device.status.host !== store.data.device.host) {
          store.data.device.host = device.status.host;
          store.save();
        }
        return;
      } catch (err) {
        log(`LED device not found: ${err.message}`);
        await new Promise((resolve) => setTimeout(resolve, 15_000).unref());
      }
    }
  }

  return {
    store,
    version,
    loop,
    hub,
    phone,
    guest,
    airplay,
    speakers,
    setup,
    get port() {
      return boundPort;
    },
    async start() {
      removeMarker = writeShowMarker({ root, log, save: saveAll });
      try {
        await new Promise((resolve, reject) => {
          server.once('error', reject);
          server.listen(listenPort(), host, resolve);
        });
      } catch (err) {
        hub.close();
        server.close();
        removeMarker();
        throw err;
      }
      boundPort = server.address().port;
      loop.start();
      await guest?.start();
      connectDevice();
      speakers.start();
      setup.start();
      airplay?.start();
      await phone.restore(takeRestartNote(boundPort, restartDir));
      return `http://127.0.0.1:${boundPort}`;
    },
    async stop() {
      await phone.close();
      guest?.stop();
      setup.stop();
      airplay?.stop();
      hub.close();
      lyrics?.close();
      loop.stop();
      eventLog.stop();
      saveAll();
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
      removeMarker();
      if (device) await Promise.race([Promise.resolve(device.close()).catch(() => {}), new Promise((r) => setTimeout(r, 1000).unref())]);
    },
  };
}
