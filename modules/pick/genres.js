import { WEIGHTS } from './weights.js';

const IDS = ['concert', 'legacy', 'drums', 'club', 'flow'];

// Substyles match by their last known word: "melodic techno" is techno, "punjabi trap" is trap.
// Language, country and mood words are simply absent, so they count for nothing.
const TABLE = {
  drums: { bhangra: 1, dhol: 1, 'hip hop': 0.9, rap: 0.8, trap: 0.9, drill: 0.9, grime: 0.7, reggaeton: 0.8, dancehall: 0.6, afrobeats: 0.5, rnb: 0.4 },
  club: {
    house: 1, techno: 1, trance: 1, edm: 1, dubstep: 1, 'drum and bass': 1, jungle: 1, breakbeat: 0.8, hardstyle: 1,
    electro: 0.8, 'electronic rock': 0.5, 'uk garage': 0.8, 'future bass': 0.8, club: 0.8, dance: 0.5, electronic: 0.4, electronica: 0.4, rave: 0.9, 'big beat': 0.6,
  },
  flow: {
    ambient: 1, acoustic: 1, ballad: 1, classical: 1, lullaby: 1, 'easy listening': 1, lounge: 1, 'new age': 1, chillout: 1,
    piano: 0.9, ghazal: 1, 'singer songwriter': 0.8, soul: 0.7, jazz: 0.7, downtempo: 0.7, 'trip hop': 0.8, sufi: 0.7, devotional: 0.8, folk: 0.4, blues: 0.5, rnb: 0.4,
  },
  concert: { rock: 1, 'electronic rock': 0.5, metal: 1, 'hard rock': 1, punk: 0.6, indie: 0.5, alternative: 0.6, 'post rock': 0.8, orchestral: 0.7, cinematic: 0.7, anthem: 0.8, grunge: 0.8 },
  legacy: { pop: 0.7, disco: 1, funk: 1, 'new wave': 0.6, bubblegum: 0.7, 'adult contemporary': 0.6 },
};

const ALIASES = [
  [/\bhiphop\b/g, 'hip hop'], [/\bdnb\b/g, 'drum and bass'], [/\bd and b\b/g, 'drum and bass'],
  [/\bdrum n bass\b/g, 'drum and bass'], [/\bdrum and bass\b/g, 'drum and bass'], [/\brhythm and blues\b/g, 'rnb'],
  [/\br and b\b/g, 'rnb'], [/\br n b\b/g, 'rnb'], [/\brb\b/g, 'rnb'],
];

const KEYS = [];
for (const id of IDS) {
  for (const [name, w] of Object.entries(TABLE[id] ?? {})) {
    let key = KEYS.find((k) => k.name === name);
    if (!key) KEYS.push(key = { name, words: name.split(' '), weights: {} });
    key.weights[id] = w;
  }
}

export function normalizeTag(name) {
  if (typeof name !== 'string' || name.length > 60) return '';
  let s = name.toLowerCase().replace(/&/g, ' and ').replace(/'/g, ' ').replace(/[^a-z0-9]+/g, ' ').trim();
  for (const [from, to] of ALIASES) s = s.replace(from, to);
  return s.replace(/\s+/g, ' ');
}

function matchTag(norm) {
  const words = norm.split(' ');
  let best = null;
  let bestEnd = -1;
  for (const key of KEYS) {
    for (let i = 0; i + key.words.length <= words.length; i++) {
      if (!key.words.every((w, j) => words[i + j] === w)) continue;
      const end = i + key.words.length;
      if (end > bestEnd || (end === bestEnd && key.words.length > best.words.length)) { best = key; bestEnd = end; }
    }
  }
  return best;
}

const votes = (c) => {
  const n = Number.isFinite(c) && c > 0 ? c : WEIGHTS.tagDefault;
  return n / (n + WEIGHTS.tagCount);
};

function merged(list) {
  const out = new Map();
  if (!Array.isArray(list)) return out;
  for (const tag of list.slice(0, 60)) {
    const norm = normalizeTag(tag?.name);
    if (!norm) continue;
    const c = Number.isFinite(tag.count) && tag.count > 0 ? tag.count : WEIGHTS.tagDefault;
    out.set(norm, (out.get(norm) ?? 0) + c);
  }
  return out;
}

// Each score is 0..1 and saturates, so many weak tags cannot outvote a clear one.
export function scoreGenres(input) {
  const { song, artist } = input ?? {};
  const sum = Object.fromEntries(IDS.map((id) => [id, 0]));
  const top = Object.fromEntries(IDS.map((id) => [id, { name: null, v: 0 }]));
  let best = { name: null, v: 0 };
  for (const [list, share] of [[song, 1], [artist, WEIGHTS.artist]]) {
    for (const [norm, count] of merged(list)) {
      const key = matchTag(norm);
      if (!key) continue;
      for (const [id, w] of Object.entries(key.weights)) {
        const v = share * votes(count) * w;
        sum[id] += v;
        if (v > top[id].v) top[id] = { name: norm, v };
        if (v > best.v) best = { name: norm, v };
      }
    }
  }
  const scores = {};
  const tops = {};
  for (const id of IDS) { scores[id] = 1 - Math.exp(-sum[id]); tops[id] = top[id].name; }
  return { scores, best: best.name, top: tops };
}
