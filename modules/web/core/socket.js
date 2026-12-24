import { reconnectDelay } from './format.js';

const SILENT_MS = 4000;
const CONNECT_MS = 6000;

// The server sends state 10 times a second, so silence means a stuck socket (common on iOS after a background trip).
export class LiveSocket {
  constructor({ url, onStatus, onJson, onBinary, createSocket = (address) => new WebSocket(address), now = () => Date.now() }) {
    Object.assign(this, { url, onStatus, onJson, onBinary, createSocket, now });
    this.ws = null;
    this.retryTimer = null;
    this.attempt = 0;
    this.lastActivity = 0;
    this.watchdog = null;
  }

  get open() {
    return this.ws !== null && this.ws.readyState === 1;
  }

  start() {
    this.connect();
    this.watchdog = setInterval(() => this.checkHealth(), 1000);
  }

  connect() {
    this.discard();
    this.onStatus('connecting');
    this.lastActivity = this.now();
    let ws;
    try {
      ws = this.createSocket(this.url);
    } catch {
      this.scheduleRetry();
      return;
    }
    ws.binaryType = 'arraybuffer';
    this.ws = ws;
    ws.onopen = () => {
      if (ws !== this.ws) return;
      this.attempt = 0;
      this.lastActivity = this.now();
      this.onStatus('open');
    };
    ws.onmessage = (event) => {
      if (ws !== this.ws) return;
      this.lastActivity = this.now();
      if (typeof event.data !== 'string') return this.onBinary(event.data);
      try {
        this.onJson(JSON.parse(event.data));
      } catch {
        // A malformed message is ignored; the next state message replaces it.
      }
    };
    ws.onclose = () => {
      if (ws !== this.ws) return;
      this.ws = null;
      this.onStatus('closed');
      this.scheduleRetry();
    };
    ws.onerror = () => ws.close();
  }

  discard() {
    clearTimeout(this.retryTimer);
    this.retryTimer = null;
    const old = this.ws;
    this.ws = null;
    if (!old) return;
    old.onopen = old.onmessage = old.onclose = old.onerror = null;
    try {
      old.close();
    } catch {
      // Already closed.
    }
  }

  scheduleRetry() {
    clearTimeout(this.retryTimer);
    this.retryTimer = setTimeout(() => this.connect(), reconnectDelay(this.attempt++));
  }

  recreate() {
    this.attempt = 0;
    this.connect();
  }

  checkHealth() {
    if (typeof document !== 'undefined' && document.hidden) return;
    if (this.ws === null) return;
    const limit = this.ws.readyState === 1 ? SILENT_MS : CONNECT_MS;
    if (this.now() - this.lastActivity <= limit) return;
    this.onStatus('closed');
    this.recreate();
  }

  send(message) {
    if (!this.open) return false;
    this.ws.send(JSON.stringify(message));
    return true;
  }
}
