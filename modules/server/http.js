import { randomBytes } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { extname, isAbsolute, join, relative, resolve } from 'node:path';
import { clientAddress, hostAllowed, originMatchesHost } from './access.js';

const MAX_BODY = 4096;
const ART_PATH = /^\/art\/([0-9a-f]{16})$/;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
};

const SHARED_ROOTS = ['listen', 'show', 'leds'];

/** Maps a URL path to a file inside the allowed folders, or null. */
export function resolveStaticPath(pathname, roots) {
  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return null;
  }
  if (/[\0\\:]/.test(decoded)) return null;
  const parts = decoded.split('/').filter(Boolean);
  if (parts.some((part) => part.startsWith('.') || part === 'tests')) return null;
  const shared = SHARED_ROOTS.includes(parts[0]);
  const root = shared ? roots[parts[0]] : roots.web;
  const rest = shared ? parts.slice(1) : parts;
  const file = resolve(root, ...(rest.length ? rest : ['index.html']));
  const rel = relative(root, file);
  if (!rel || rel.startsWith('..') || isAbsolute(rel)) return null;
  return Object.hasOwn(MIME, extname(file).toLowerCase()) ? file : null;
}

function securityHeaders(type, csp) {
  return {
    'Content-Type': type,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Cross-Origin-Resource-Policy': 'same-origin',
    'Content-Security-Policy': csp,
  };
}

const appCsp = (host) =>
  [
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self'",
    "media-src 'self' blob:",
    `connect-src 'self' ws://${host}`,
    "worker-src 'self' blob:",
    "manifest-src 'self'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join('; ');

const pairCsp = (nonce) =>
  `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`;

function send(res, status, type, body, extra = {}) {
  res.writeHead(status, { ...securityHeaders(type, "default-src 'none'"), ...extra });
  res.end(body);
}

const sendText = (res, status, message) => send(res, status, 'text/plain; charset=utf-8', message);
const sendJson = (res, status, value, extra) => send(res, status, 'application/json', JSON.stringify(value), extra);

function readBody(req) {
  return new Promise((done) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size <= MAX_BODY) chunks.push(chunk);
      else if (size > MAX_BODY * 4) req.destroy();
    });
    req.on('end', () => done(size <= MAX_BODY ? Buffer.concat(chunks).toString('utf8') : null));
    req.on('error', () => done(null));
  });
}

function sendBuffer(req, res, buffer, type) {
  const headers = { ...securityHeaders(type, "default-src 'none'"), 'Accept-Ranges': 'bytes' };
  const range = req.headers.range;
  let start = 0;
  let end = buffer.length - 1;
  let status = 200;
  if (range) {
    const m = /^bytes=(\d*)-(\d*)$/.exec(range);
    if (m && (m[1] || m[2])) {
      if (m[1]) {
        start = Number(m[1]);
        if (m[2]) end = Math.min(end, Number(m[2]));
      } else {
        start = Math.max(0, buffer.length - Number(m[2]));
      }
      status = 206;
    }
    if (!m || start > end || start >= buffer.length) {
      res.writeHead(416, { ...headers, 'Content-Range': `bytes */${buffer.length}` });
      return res.end();
    }
  }
  if (status === 206) headers['Content-Range'] = `bytes ${start}-${end}/${buffer.length}`;
  headers['Content-Length'] = end - start + 1;
  res.writeHead(status, headers);
  res.end(req.method === 'HEAD' ? undefined : buffer.subarray(start, end + 1));
}

async function sendFile(req, res, file, host) {
  const info = await stat(file).catch(() => null);
  if (!info?.isFile()) return sendText(res, 404, 'Not found');
  const type = MIME[extname(file).toLowerCase()];
  res.writeHead(200, { ...securityHeaders(type, appCsp(host)), 'Content-Length': info.size });
  if (req.method === 'HEAD') return res.end();
  createReadStream(file).on('error', () => res.destroy()).pipe(res);
}

/**
 * kind 'loopback' trusts the local machine; kind 'lan' (phones) serves only the
 * PIN page until a valid session cookie shows up.
 */
export function createHttpHandler({ kind, hosts, roots, access, pairPage, demoWav, art = () => null, onLockout, log = () => {} }) {
  async function pair(req, res, host) {
    if (req.headers.origin !== undefined && !originMatchesHost(req.headers.origin, host)) return sendText(res, 403, 'Forbidden');
    if (Number(req.headers['content-length']) > MAX_BODY) return send(res, 413, 'text/plain', 'Too large', { Connection: 'close' });
    const body = await readBody(req);
    if (body === null) return send(res, 413, 'text/plain', 'Too large', { Connection: 'close' });
    let pin;
    try {
      pin = JSON.parse(body)?.pin;
    } catch {
      pin = undefined;
    }
    if (typeof pin !== 'string' || !/^\d{6}$/.test(pin)) return sendJson(res, 400, { ok: false });
    const outcome = access.attempt(clientAddress(req.socket), pin);
    if (outcome.result === 'ok') return sendJson(res, 200, { ok: true }, { 'Set-Cookie': access.cookieFor(outcome.token) });
    if (outcome.result === 'wrong') return sendJson(res, 401, { ok: false });
    if (outcome.result === 'off') return sendJson(res, 403, { ok: false });
    if (outcome.result === 'locked') onLockout();
    return sendJson(res, 429, { ok: false, locked: outcome.result === 'locked' }, { 'Retry-After': '60' });
  }

  async function route(req, res) {
    const host = req.headers.host;
    if (!hostAllowed(host, hosts())) return sendText(res, 421, 'Unexpected host');
    let pathname;
    try {
      if (!req.url.startsWith('/')) throw new Error('bad url');
      pathname = new URL(req.url, 'http://placeholder').pathname;
    } catch {
      return sendText(res, 400, 'Bad request');
    }
    const readOnly = req.method === 'GET' || req.method === 'HEAD';
    if (kind === 'lan' && req.method === 'POST' && pathname === '/pair') return pair(req, res, host);
    if (kind === 'lan' && !access.isAuthorised(req.headers.cookie)) {
      // The QR code's link: pairs this phone and goes on to the page without the secret in the address bar.
      const secret = readOnly && pathname === '/' ? new URL(req.url, 'http://placeholder').searchParams.get('k') : null;
      if (secret !== null) {
        const outcome = access.attemptLink(clientAddress(req.socket), secret);
        if (outcome.result === 'ok') return send(res, 302, 'text/plain', 'Paired', { Location: '/', 'Set-Cookie': access.cookieFor(outcome.token) });
        if (outcome.result === 'locked') onLockout();
      }
      if (readOnly && (pathname === '/' || pathname === '/pair.html')) {
        const nonce = randomBytes(16).toString('base64');
        const html = pairPage.replaceAll('{{nonce}}', nonce).replaceAll('{{mode}}', access.pinRequired ? 'pin' : 'scan');
        return send(res, 200, MIME['.html'], req.method === 'HEAD' ? undefined : html, securityHeaders(MIME['.html'], pairCsp(nonce)));
      }
      return sendText(res, 401, access.pinRequired ? 'Enter the PIN first' : 'Scan the QR code on the PC first');
    }
    if (!readOnly) return send(res, 405, 'text/plain', 'Method not allowed', { Allow: 'GET, HEAD' });
    if (pathname === '/demo.wav') return sendBuffer(req, res, await demoWav(), 'audio/wav');
    const artHash = ART_PATH.exec(pathname)?.[1];
    if (artHash) {
      const image = art(artHash);
      if (!image) return sendText(res, 404, 'Not found');
      // Same limits as the page, but the image itself may be cached: its address is a hash of its bytes.
      res.writeHead(200, { ...securityHeaders(image.type, "default-src 'none'; sandbox"), 'Cache-Control': 'private, max-age=3600', 'Content-Length': image.bytes.length });
      return res.end(req.method === 'HEAD' ? undefined : image.bytes);
    }
    const file = resolveStaticPath(pathname, roots);
    if (!file) return sendText(res, 404, 'Not found');
    return sendFile(req, res, file, host);
  }

  return async (req, res) => {
    try {
      await route(req, res);
    } catch (err) {
      log(`http: ${err.message}`);
      if (res.headersSent) res.destroy();
      else sendText(res, 500, 'Server error');
    }
  };
}

export const moduleRoots = (modulesDir) => ({
  web: join(modulesDir, 'web'),
  listen: join(modulesDir, 'listen'),
  show: join(modulesDir, 'show'),
  leds: join(modulesDir, 'leds'),
});
