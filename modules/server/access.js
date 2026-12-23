import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { execFile } from 'node:child_process';
import { networkInterfaces } from 'node:os';

const COOKIE = 'show_session';
const SESSION_SECONDS = 86400;

export function clientAddress(socket) {
  return (socket.remoteAddress ?? '').replace(/^::ffff:/, '');
}

export const isLoopbackAddress = (address) => address === '::1' || /^127\./.test(address);

export function isPrivateIPv4(ip) {
  const p = ip.split('.').map(Number);
  if (p.length !== 4 || p.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return false;
  return p[0] === 10 || (p[0] === 172 && p[1] >= 16 && p[1] <= 31) || (p[0] === 192 && p[1] === 168);
}

export const hostAllowed = (host, allowed) => typeof host === 'string' && allowed.has(host.toLowerCase());
export const originMatchesHost = (origin, host) => typeof origin === 'string' && origin === `http://${host}`;

const digest = (value) => createHash('sha256').update(value).digest();

/** PIN, sessions and brute-force limits for phone access. */
export class PhoneAccess {
  constructor({ now = Date.now, perAddress = 5, total = 30, windowMs = 60_000 } = {}) {
    this.now = now;
    this.perAddress = perAddress;
    this.total = total;
    this.windowMs = windowMs;
    this.on = false;
    this.pin = null;
    // Two ways to pair a phone: scan the QR code (a private link with a secret, no typing; the default) or type a PIN.
    this.pinRequired = false;
    this.token = null;
    this.sessions = new Set();
    this.failures = new Map();
    this.totalFailures = 0;
  }

  enable() {
    this.pin = String(randomInt(0, 1_000_000)).padStart(6, '0');
    this.token = randomBytes(16).toString('hex');
    this.on = true;
    this.sessions.clear();
    this.failures.clear();
    this.totalFailures = 0;
    return this.pin;
  }

  disable() {
    this.on = false;
    this.pin = null;
    this.token = null;
    this.sessions.clear();
  }

  /** Switching the way of pairing signs every phone out, so none keeps access it was not given by the new way. */
  setPinRequired(on) {
    if (this.pinRequired === on) return;
    this.pinRequired = on;
    this.sessions.clear();
  }

  /** The PIN way. Returns { result: 'ok', token } | { result: 'wrong' | 'limited' | 'locked' | 'off' }. */
  attempt(address, pin) {
    return this.#check(address, pin, this.pin, this.pinRequired);
  }

  /** The QR way: the secret from the link. Same limits and result words; refused while a PIN is required. */
  attemptLink(address, secret) {
    return this.#check(address, secret, this.token, !this.pinRequired);
  }

  #check(address, given, expected, allowed) {
    if (!this.on) return { result: 'off' };
    if (!allowed || typeof given !== 'string') return { result: 'wrong' };
    if (this.totalFailures >= this.total) return { result: 'locked' };
    const t = this.now();
    const recent = (this.failures.get(address) ?? []).filter((at) => t - at < this.windowMs);
    this.failures.set(address, recent);
    if (recent.length >= this.perAddress) return { result: 'limited' };
    if (timingSafeEqual(digest(given), digest(expected))) {
      const token = randomBytes(32).toString('hex');
      this.sessions.add(token);
      return { result: 'ok', token };
    }
    recent.push(t);
    this.totalFailures++;
    return { result: this.totalFailures >= this.total ? 'locked' : 'wrong' };
  }

  isAuthorised(cookieHeader) {
    if (!this.on || typeof cookieHeader !== 'string') return false;
    for (const part of cookieHeader.split(';')) {
      const [key, value] = part.trim().split('=');
      if (key === COOKIE && this.sessions.has(value)) return true;
    }
    return false;
  }

  cookieFor(token) {
    return `${COOKIE}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${SESSION_SECONDS}`;
  }
}

/** Picks the private IPv4 address of the adapter with the default route when it can tell. */
export function pickLanAddress(interfaces, routeAddresses = []) {
  const candidates = [];
  for (const addresses of Object.values(interfaces)) {
    for (const a of addresses ?? []) {
      if ((a.family === 'IPv4' || a.family === 4) && !a.internal && isPrivateIPv4(a.address)) candidates.push(a.address);
    }
  }
  return routeAddresses.find((ip) => candidates.includes(ip)) ?? candidates[0] ?? null;
}

function defaultRouteAddresses() {
  return new Promise((resolve) => {
    execFile('route', ['print', '-4', '0.0.0.0'], { timeout: 3000, windowsHide: true }, (err, out) => {
      if (err) return resolve([]);
      const rows = [];
      for (const line of out.split(/\r?\n/)) {
        const m = /^\s*0\.0\.0\.0\s+0\.0\.0\.0\s+\S+\s+(\d+\.\d+\.\d+\.\d+)\s+(\d+)/.exec(line);
        if (m) rows.push({ ip: m[1], metric: Number(m[2]) });
      }
      resolve(rows.sort((a, b) => a.metric - b.metric).map((r) => r.ip));
    });
  });
}

export async function findLanAddress() {
  return pickLanAddress(networkInterfaces(), await defaultRouteAddresses());
}
