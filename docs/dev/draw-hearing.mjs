// Draws docs/img/hearing.svg: what the real analyser makes of the generated test track. No recorded music is used.
// node docs/dev/draw-hearing.mjs
import { writeFileSync } from 'node:fs';
import { Analyser, makeTrack } from '../../modules/listen/index.js';

const track = makeTrack({ bpm: 124, rate: 48000, sections: [['breakdown', 4], ['groove', 8], ['build', 8], ['drop', 4]] });
const analyser = new Analyser(track.rate);
const step = 512;
const events = [];
const levels = [];
const moods = [];
for (let i = 0; i < track.samples.length; i += step) {
  events.push(...analyser.push(track.samples.subarray(i, i + step)));
  levels.push({ ...analyser.levels });
  if (moods.at(-1)?.name !== analyser.moment) moods.push({ name: analyser.moment, at: analyser.time });
}

const [W, LEFT, WIDE] = [1200, 150, 1010];
const seconds = track.samples.length / track.rate;
const x = (t) => +(LEFT + (t / seconds) * WIDE).toFixed(1);
const of = (type) => events.filter((e) => e.type === type);
const label = (y, text) => `<text x="${LEFT - 24}" y="${y}" class="name" text-anchor="end">${text}</text>`;
const parts = [];

const BANDS = [['air', 'Air'], ['high', 'Highs'], ['mid', 'Mids'], ['low', 'Lows'], ['bass', 'Bass']];
BANDS.forEach(([id, name], k) => {
  const base = 74 + k * 44;
  const points = [];
  for (let c = 0; c < 505; c++) {
    const from = Math.floor((c / 505) * levels.length);
    const to = Math.max(from + 1, Math.floor(((c + 1) / 505) * levels.length));
    points.push(`${LEFT + c * 2} ${(base - 36 * Math.max(...levels.slice(from, to).map((l) => l[id]))).toFixed(1)}`);
  }
  parts.push(label(base - 8, name), `<path d="M${LEFT} ${base}L${points.join('L')}L${LEFT + WIDE} ${base}Z" fill="#ff6ea5" opacity="${1 - k * 0.13}"/>`);
});

const lanes = [['hat', 'Hats', 5], ['snare', 'Snares', 9], ['kick', 'Kicks', 11]];
lanes.forEach(([type, name, h], k) => {
  const y = 296 + k * 32;
  parts.push(label(y + 6, name), ...of(type).map((e) => `<rect x="${x(e.time) - 1.5}" y="${y - h}" width="3" height="${h * 2}" rx="1.5" fill="#ffcde1"/>`));
});
parts.push(label(434, 'Notes'), ...of('note').map((e) => `<circle cx="${x(e.time)}" cy="${(454 - e.pitch * 56).toFixed(1)}" r="3.5" fill="#fff"/>`));

const MOODS = { silence: 'Silence', calm: 'Calm', groove: 'Groove', build: 'Build-up', drop: 'Drop' };
const SHADE = { silence: '#171215', calm: '#3a2430', groove: '#7a3354', build: '#c04b7d', drop: '#ff6ea5' };
parts.push(label(507, 'Mood'));
moods.forEach((m, k) => {
  const [from, to] = [x(k ? m.at : 0), x(moods[k + 1]?.at ?? seconds)];
  parts.push(`<rect x="${from}" y="484" width="${Math.max(0, to - from - 3).toFixed(1)}" height="34" rx="6" fill="${SHADE[m.name]}"/>`);
  if (to - from > 90) parts.push(`<text x="${from + 12}" y="507" class="mood"${m.name === 'drop' ? ' style="fill:#1a1418"' : ''}>${MOODS[m.name]}</text>`);
});
for (const d of of('drop')) parts.push(`<path d="M${x(d.time)} 34V478" stroke="#fff" stroke-width="2"/>`, `<text x="${x(d.time) + 8}" y="28" class="mood">Drop heard</text>`);

writeFileSync(new URL('../img/hearing.svg', import.meta.url), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} 540" role="img" aria-label="What the engine hears in a song">
<style>text{font-family:"Segoe UI",system-ui,-apple-system,Roboto,sans-serif}.name{fill:#fff;font-size:17px;font-weight:600}.mood{fill:#fff;font-size:16px}</style>
<rect width="${W}" height="540" rx="18" fill="#0a0a0b"/>
${parts.join('\n')}
</svg>
`);
const count = (t) => `${t} ${of(t).length}`;
console.log(['kick', 'snare', 'hat', 'note', 'hit', 'section', 'drop'].map(count).join(', '), '| bpm', analyser.tempo.bpm.toFixed(1), analyser.tempo.locked);
console.log('true drops', track.dropTimes, 'heard', of('drop').map((d) => d.time.toFixed(2)), moods.map((m) => `${m.name}@${m.at.toFixed(1)}`).join(' '));
