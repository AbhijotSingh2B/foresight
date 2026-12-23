import http from 'node:http';
import { WebSocketServer } from 'ws';

const DEFAULTS = { mac: 'a1b2c3d4e5f6', count: 30, wledType: 30, maxpwr: 850, ledma: 55, bri: 128, delayMs: 0 };

export class FakeWled {
  constructor(options = {}) {
    this.options = { ...DEFAULTS, ...options };
    this.requests = [];
    this.inFlight = 0;
    this.maxInFlight = 0;
    this.lockedSockets = new Set();
    this.pixelTimer = null;
  }

  info() {
    return {
      ver: '16.0.1', name: 'Fake', mac: this.options.mac, live: false,
      leds: { count: this.options.count, pwr: 123, fps: 42, maxpwr: this.options.maxpwr },
      wifi: { signal: 77 },
    };
  }

  async #answer(req, res) {
    this.requests.push(`${req.method} ${req.url}`);
    this.inFlight += 1;
    this.maxInFlight = Math.max(this.maxInFlight, this.inFlight);
    if (this.options.delayMs) await new Promise((resolve) => setTimeout(resolve, this.options.delayMs));
    this.inFlight -= 1;
    const bodies = {
      '/json/info': this.info(),
      '/json/state': { on: true, bri: this.options.bri, ...(this.options.seg ? { seg: this.options.seg } : {}) },
      '/json/cfg': { hw: { led: { maxpwr: this.options.maxpwr, ins: [{ type: this.options.wledType, ledma: this.options.ledma, maxpwr: this.options.maxpwr }] } } },
    };
    const body = bodies[req.url];
    res.writeHead(body ? 200 : 404, { 'content-type': 'application/json' });
    res.end(JSON.stringify(body ?? {}));
  }

  async start(port = 0, address = '127.0.0.1') {
    this.server = http.createServer((req, res) => this.#answer(req, res));
    this.sockets = new Set();
    this.server.on('connection', (socket) => {
      this.sockets.add(socket);
      socket.on('close', () => this.sockets.delete(socket));
    });
    this.wss = new WebSocketServer({ server: this.server, path: '/ws' });
    this.wsMessages = [];
    this.wss.on('connection', (client) => {
      client.on('message', (data, isBinary) => {
        if (isBinary) return;
        this.wsMessages.push(data.toString());
        if (JSON.parse(data.toString()).lv) {
          client.send(JSON.stringify({ state: { on: true } }));
          client.send(Uint8Array.from([0x4c, 1, ...this.pixels()]));
        }
      });
    });
    await new Promise((resolve) => this.server.listen(port, address, resolve));
    this.port = this.server.address().port;
    return this;
  }

  pixels() {
    return Array.from({ length: this.options.count * 3 }, (_, i) => i % 3 === 0 ? 40 : 0);
  }

  dropWebSockets() {
    for (const client of this.wss.clients) client.terminate();
  }

  async stop() {
    for (const client of this.wss.clients) client.terminate();
    for (const socket of this.sockets) socket.destroy();
    await new Promise((resolve) => this.server.close(resolve));
  }
}

export async function waitFor(condition, timeoutMs = 5000, stepMs = 10) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await condition()) return;
    await new Promise((resolve) => setTimeout(resolve, stepMs));
  }
  throw new Error('timed out waiting for condition');
}
