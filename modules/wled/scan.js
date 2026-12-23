import { networkInterfaces } from 'node:os';

export function normaliseMac(mac) {
  return String(mac ?? '').toLowerCase().replace(/[^0-9a-f]/g, '');
}

export function subnetOf(host) {
  const parts = /^(\d+)\.(\d+)\.(\d+)\.\d+$/.exec(host);
  if (parts) return `${parts[1]}.${parts[2]}.${parts[3]}`;
  for (const addresses of Object.values(networkInterfaces())) {
    for (const address of addresses ?? []) {
      if (address.family === 'IPv4' && !address.internal) return address.address.split('.').slice(0, 3).join('.');
    }
  }
  return null;
}

export async function getJson(url, timeoutMs, signal) {
  const response = await fetch(url, { signal: AbortSignal.any([AbortSignal.timeout(timeoutMs), signal]) });
  if (!response.ok) throw new Error(`${url} answered ${response.status}`);
  return response.json();
}

export function looksLikeWled(info) {
  return Boolean(info && typeof info.ver === 'string' && info.leds && typeof info.leds.count === 'number');
}

// Probes every address in the /24 with a small number in flight; returns the first matching host.
export async function scanSubnet({ subnet, port, mac, timeoutMs, concurrency, signal }) {
  const wanted = normaliseMac(mac);
  const addresses = Array.from({ length: 254 }, (_, i) => `${subnet}.${i + 1}`);
  let found = null;
  const worker = async () => {
    while (found === null && !signal.aborted) {
      const host = addresses.shift();
      if (host === undefined) return;
      try {
        const info = await getJson(`http://${host}:${port}/json/info`, timeoutMs, signal);
        if (looksLikeWled(info) && (!wanted || normaliseMac(info.mac) === wanted)) found ??= host;
      } catch {
        // an address with nothing on it is the normal case
      }
    }
  };
  await Promise.all(Array.from({ length: concurrency }, worker));
  return found;
}

// Probes every address in the /24 and returns every WLED device that answers, as [{ host, name, mac, count, version }].
export async function scanAll({ subnet, port, timeoutMs, concurrency, signal }) {
  const addresses = Array.from({ length: 254 }, (_, i) => `${subnet}.${i + 1}`);
  const found = [];
  const worker = async () => {
    while (!signal.aborted) {
      const host = addresses.shift();
      if (host === undefined) return;
      try {
        const info = await getJson(`http://${host}:${port}/json/info`, timeoutMs, signal);
        if (looksLikeWled(info)) found.push({ host, name: String(info.name ?? ''), mac: String(info.mac ?? ''), count: info.leds.count, version: info.ver });
      } catch {
        // an address with nothing on it is the normal case
      }
    }
  };
  await Promise.all(Array.from({ length: concurrency }, worker));
  return found.sort((a, b) => Number(a.host.split('.').pop()) - Number(b.host.split('.').pop()));
}
