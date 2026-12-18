// Auto light theme: picks a theme for each song, then nudges it per song part. All the rules are the
// tables below, so they are easy to edit. Browser-safe, no state outside AutoTheme.

// ---- Song start: genre tags first, then the sound.
// A rule fires when one of its `tags` is among the song's genre tags (as a whole word or phrase).
// `themes` are the candidates; a song always gets the same one (a hash of its key), and never the
// one the last song had when there is another. `label` is what the event log says.
export const GENRE_RULES = [
  { label: 'hip-hop', tags: ['hip hop', 'rap', 'trap', 'drill', 'grime', 'dhol', 'bhangra', 'reggaeton', 'dancehall', 'punjabi'], themes: ['fire'] },
  { label: 'R&B', tags: ['rnb', 'soul', 'neo soul', 'nusoul', 'ballad', 'romantic', 'love song', 'lovers rock'], themes: ['sunset', 'candy'] },
  { label: 'afro', tags: ['afrobeats', 'afro house', 'afrobeat', 'amapiano', 'deep house', 'melodic house', 'organic house', 'downtempo'], themes: ['aurora', 'ocean'] },
  { label: 'house', tags: ['house', 'techno', 'trance', 'edm', 'electro', 'dubstep', 'drum and bass', 'club', 'dance', 'electronic', 'rave'], themes: ['neon', 'ocean'] },
  { label: 'rock', tags: ['rock', 'metal', 'punk', 'grunge', 'alternative', 'indie'], themes: ['fire', 'ice'] },
  { label: 'calm', tags: ['ambient', 'acoustic', 'classical', 'new age', 'chillout', 'lullaby', 'piano', 'folk', 'jazz', 'sufi', 'ghazal'], themes: ['forest', 'aurora'] },
  { label: 'pop', tags: ['pop', 'disco', 'funk', 'synthpop'], themes: ['candy', 'neon'] },
];

// No tags (or none matched): the system the picker chose, and for a quiet start the sound mood.
export const SYSTEM_THEMES = {
  club: ['neon', 'ocean'],
  drums: ['fire', 'candy'],
  flow: ['aurora', 'forest'],
  concert: ['ice', 'fire'],
  legacy: ['candy', 'neon'],
};
export const MOOD_THEMES = { calm: ['forest', 'aurora'], silence: null };
export const FALLBACK_THEMES = ['neon', 'ocean'];

// A slow start (the sound mood is calm) moves a tag's pick to these, when the tag is not already calm.
export const SOFT_THEMES = ['sunset', 'candy', 'aurora', 'forest'];
export const SOFT_FOR = ['R&B', 'afro', 'pop', 'house', 'hip-hop', 'rock'];

// ---- Song parts. The song's family is kept: each base theme has a cooler theme for a calm part, a
// warmer one for a build and a more intense one for a drop. A verse, a chorus and a breakdown (a calm
// part after a drop) go back to the base theme.
export const PART_THEMES = {
  neon: { calm: 'ocean', build: 'candy', drop: 'fire' },
  sunset: { calm: 'aurora', build: 'candy', drop: 'fire' },
  ocean: { calm: 'ice', build: 'aurora', drop: 'neon' },
  forest: { calm: 'aurora', build: 'ocean', drop: 'neon' },
  fire: { calm: 'sunset', build: 'sunset', drop: 'candy' },
  candy: { calm: 'sunset', build: 'neon', drop: 'neon' },
  aurora: { calm: 'ocean', build: 'neon', drop: 'neon' },
  ice: { calm: 'ocean', build: 'aurora', drop: 'neon' },
};

export const TIMING = {
  fade: 2, // s, colour cross-fade
  dropFade: 0.5, // s, a drop: it lands on the drop
  minGap: 20, // s between changes, except a drop (below)
  dropGap: 8, // s a drop may follow the last change
  minPart: 8, // s a part must last before it may change the colour
  settle: 30, // s after a song starts in which late genre tags may still choose the song's base theme
};

const normalise = (name) => String(name ?? '').toLowerCase().replace(/&/g, ' and ').replace(/\br and b\b|\brhythm and blues\b|\brb\b/g, 'rnb').replace(/[^a-z0-9]+/g, ' ').trim();

function hasTag(tag, wanted) {
  return ` ${tag} `.includes(` ${wanted} `);
}

function hash(text) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** The base theme for a song: { id, why } from tags [{ name, count }], the picked system and the mood. */
export function chooseBase({ tags = [], system = null, moment = null, key = '', avoid = null } = {}) {
  const list = (Array.isArray(tags) ? tags : []).map((t) => ({ name: normalise(t?.name ?? t), count: Number.isFinite(t?.count) && t.count > 0 ? t.count : 1 })).filter((t) => t.name);
  let best = null;
  GENRE_RULES.forEach((rule, order) => {
    let score = 0;
    for (const t of list) if (rule.tags.some((w) => hasTag(t.name, w))) score += t.count;
    if (score > 0 && (!best || score > best.score)) best = { rule, score, order };
  });
  const soft = moment === 'calm';
  let themes;
  let why;
  if (best) {
    themes = best.rule.themes;
    why = best.rule.label;
    if (soft && SOFT_FOR.includes(best.rule.label)) {
      themes = SOFT_THEMES;
      why += ', soft';
    }
  } else if (soft && MOOD_THEMES.calm) {
    themes = MOOD_THEMES.calm;
    why = `${system ? `${system}, ` : ''}soft`;
  } else if (system && SYSTEM_THEMES[system]) {
    themes = SYSTEM_THEMES[system];
    why = system;
  } else {
    themes = FALLBACK_THEMES;
    why = 'no tags yet';
  }
  const fresh = themes.filter((id) => id !== avoid);
  const pool = fresh.length ? fresh : themes;
  return { id: pool[hash(String(key)) % pool.length], why };
}

// Part names. A calm part before any drop is "calm"; after a drop it is a "breakdown".
export function partOf(moment, sawDrop) {
  if (moment === 'drop') return 'drop';
  if (moment === 'build') return 'build';
  if (moment === 'calm') return sawDrop ? 'breakdown' : 'calm';
  if (moment === 'groove') return sawDrop ? 'chorus' : 'verse';
  return null; // silence and unknown moods change nothing
}

const PART_KEY = { drop: 'drop', build: 'build', calm: 'calm' }; // the rest return to the base theme

/** Which theme a part wants, given the song's base theme. */
export function themeForPart(base, part) {
  const key = PART_KEY[part];
  return key ? PART_THEMES[base]?.[key] ?? base : base;
}

/**
 * Call update() every frame while the Auto theme is on. It returns null, or a change
 * { id, fade, reason, part } to cross-fade to; the caller logs `reason` and applies it.
 */
export class AutoTheme {
  constructor({ names = {} } = {}) {
    this.names = names; // id -> display name, for log lines
    this.avoid = null;
    this.reset();
  }

  reset() {
    this.key = undefined;
    this.base = null;
    this.current = null;
    this.songAt = -Infinity;
    this.changeAt = -Infinity;
    this.sawDrop = false;
    this.moment = null;
    this.momentAt = 0;
    this.applied = null; // the part the shown theme was chosen for
    this.hadTags = false;
  }

  name(id) {
    return this.names[id] ?? id;
  }

  update({ time, key = null, tags = [], system = null, moment = null }) {
    if (!Number.isFinite(time)) return null;
    const songKey = key ?? 'none';
    if (songKey !== this.key) {
      this.avoid = this.current ?? this.avoid;
      const last = this.current;
      this.reset();
      this.avoid = last;
      this.key = songKey;
      this.songAt = time;
      this.moment = moment;
      this.momentAt = time;
      this.hadTags = tags.length > 0;
      const { id, why } = chooseBase({ tags, system, moment, key: songKey, avoid: this.avoid });
      this.base = id;
      this.baseWhy = why;
      this.applied = partOf(moment, false) ?? 'verse';
      return this.change(id, time, TIMING.fade, `Theme ${this.name(id)}, Auto: ${why}`);
    }
    if (moment !== this.moment) {
      this.moment = moment;
      this.momentAt = time;
    }
    if (moment === 'drop') this.sawDrop = true;
    // Genre tags can arrive a few seconds into a song: they may still choose the song's base theme.
    if (!this.hadTags && tags.length && time - this.songAt <= TIMING.settle) {
      this.hadTags = true;
      const { id, why } = chooseBase({ tags, system, moment: null, key: songKey, avoid: this.avoid });
      this.base = id;
      this.baseWhy = why;
      this.applied = null;
      if (id !== this.current) return this.change(id, time, TIMING.fade, `Theme ${this.name(id)}, Auto: ${why}`);
      return null;
    }
    const part = partOf(moment, this.sawDrop);
    if (!part || part === this.applied) return null;
    const wanted = themeForPart(this.base, part);
    const drop = part === 'drop';
    const old = time - this.momentAt;
    if (drop ? time - this.changeAt < TIMING.dropGap : old < TIMING.minPart || time - this.changeAt < TIMING.minGap) return null;
    this.applied = part;
    if (wanted === this.current) return null;
    return this.change(wanted, time, drop ? TIMING.dropFade : TIMING.fade, `Theme ${this.name(wanted)}, Auto: ${part}`, part);
  }

  change(id, time, fade, reason, part = null) {
    this.current = id;
    this.changeAt = time;
    return { id, fade, reason, part };
  }
}
