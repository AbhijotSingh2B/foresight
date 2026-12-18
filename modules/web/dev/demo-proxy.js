// Dev only: sits in front of fake-server.js (port 4190 by default) and adds the fields the real server will send
// (per-system sliders, teachSongs, defaults, version), so the Setup cards can be seen without the other branch.
// Run: node modules/web/dev/demo-proxy.js  then open http://127.0.0.1:4192
import { createServer, request } from 'node:http';
import { WebSocketServer, WebSocket } from 'ws';

const UP = Number(process.env.UPSTREAM ?? 4190);
const PORT = Number(process.env.PORT ?? 4192);
const slider = (id, label, min, max, step, def, hint) => ({ id, label, min, max, step, default: def, hint });
const EXTRA = {
  version: '2.0.0+demo',
  defaults: { show: {} },
  auto: { name: 'Auto', kind: 'independent', sliders: [slider('switchy', 'Switching', 0, 1, 0.05, 0.5, 'How readily Auto changes system'), slider('hold', 'Hold seconds', 5, 60, 1, 20)] },
  systems: [
    { id: 'concert', name: 'Concert', description: 'Slow flashes, big drops', kind: 'dependent', sliders: [slider('bloom', 'Bloom', 0, 2, 0.1, 1, 'Size of the drop bloom')] },
    { id: 'legacy', name: 'Legacy', description: 'Busy and colourful', kind: 'independent', sliders: [slider('busy', 'Busyness', 0, 1, 0.05, 0.6), slider('colour', 'Colour spread', 0, 1, 0.05, 0.4)] },
    { id: 'drums', name: 'Drums', description: 'Dhol and hip-hop', kind: 'dependent', sliders: [] },
  ],
};
const sliderValues = { auto: { switchy: 0.5, hold: 20 }, concert: { bloom: 1 }, legacy: { busy: 0.6, colour: 0.4 } };
let teachSongs = false;

const http = createServer((req, res) => {
  const up = request({ host: '127.0.0.1', port: UP, path: req.url, method: req.method, headers: req.headers }, (answer) => {
    res.writeHead(answer.statusCode, answer.headers);
    answer.pipe(res);
  });
  up.on('error', () => res.writeHead(502).end());
  req.pipe(up);
});
const wss = new WebSocketServer({ server: http, path: '/live' });
wss.on('connection', (client) => {
  const up = new WebSocket(`ws://127.0.0.1:${UP}/live`);
  const queue = [];
  up.on('open', () => queue.splice(0).forEach((m) => up.send(m)));
  client.on('message', (data) => {
    const text = data.toString();
    try {
      const m = JSON.parse(text);
      if (m.type === 'slider') {
        (sliderValues[m.system] ??= {})[m.id] = m.value;
        return client.send(JSON.stringify({ type: 'settings', settings: { systemSliders: sliderValues } }));
      }
      if (m.type === 'set' && 'teachSongs' in m.settings) teachSongs = m.settings.teachSongs;
    } catch {}
    if (up.readyState === WebSocket.OPEN) up.send(text);
    else queue.push(text);
  });
  up.on('message', (data, isBinary) => {
    if (isBinary) return client.send(data, { binary: true });
    const m = JSON.parse(data.toString());
    if (m.type === 'hello') Object.assign(m, EXTRA, { systems: m.systems.map((sys) => EXTRA.systems.find((x) => x.id === sys.id) ?? { ...sys, kind: 'dependent', sliders: [] }), settings: { ...m.settings, systemSliders: sliderValues, teachSongs } });
    client.send(JSON.stringify(m));
  });
  client.on('close', () => up.close());
});
http.listen(PORT, '127.0.0.1', () => console.log(`Demo proxy: http://127.0.0.1:${PORT}/`));
