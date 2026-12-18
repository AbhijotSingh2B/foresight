const MAX_LENGTH = 200;
const MAX_ARTIST = 100;

const JUNK_WORDS = [
  'official', 'video', 'audio', 'music video', 'lyric', 'lyrics', 'visualizer', 'visualiser', 'hd', 'hq', '4k', '8k',
  '1080p', '720p', 'mv', 'm/v', 'explicit', 'clean', 'full song', 'full video', 'full audio', 'out now', 'new',
  'with lyrics', 'lyrics video', 'audio only', 'topic', 'promo', 'trailer', 'teaser', 'premiere', 'free download',
  'hd video', 'hq audio', 'official audio', 'official video', 'official music video', 'official lyric video',
];
const JUNK = new RegExp(`^(?:${JUNK_WORDS.map(escapeRegex).join('|')}|official .{0,30}|.{0,30} official|.{0,30} video|.{0,30} audio|.{0,30} lyrics?)$`, 'i');
const VERSION = /\b(?:remix|mix|edit|version|remaster(?:ed)?|live|acoustic|instrumental|cover|slowed|reverb|sped up|extended|radio|bootleg|rework|vip|dub|mashup|reprise)\b/i;
const FEAT = /\s*[([]?\s*\b(?:feat|ft|featuring)\b\.?\s.*$/i;
const TRAILING_JUNK = /\s+(?:official\s+(?:music\s+)?(?:video|audio|lyric\s+video|visuali[sz]er)|(?:lyric|lyrics)\s+video|with\s+lyrics|(?:hd|hq|4k|8k)(?:\s+video|\s+audio)?)\s*$/i;
const CHANNEL_WORDS = /\b(?:records?|recordings|entertainment|official|vevo|channel|label|network|media|films?|studios?|productions?|music)\b|\b(?:tv|series|lyrics?|audio|videos?)\s*$/i;
const GENERIC_ARTIST = /^(?:unknown(?: artist)?|various artists?|youtube|youtube music|n\/a|none|va|artist)$/i;
const DASH = /\s+[-\u2013\u2014]\s+/;

export function cleanTitle(input) {
  try {
    return clean(input);
  } catch {
    return null;
  }
}

function clean(input) {
  if (!input || typeof input !== 'object') return null;
  const rawTitle = tidy(input.title);
  const channel = cleanArtist(input.artist);
  if (!rawTitle) return null;

  const topic = isTopic(input.artist);
  let text = rawTitle.split(/\s+\|\s+/)[0];
  text = stripBrackets(text);
  text = text.replace(TRAILING_JUNK, '').trim();

  const parts = splitDashes(text);
  const found = pickParts(parts, channel, topic);
  if (!found) return null;
  const title = finishTitle(found.title);
  const artist = cleanArtist(found.artist);
  if (!title || !artist) return null;
  return { title, artist };
}

function pickParts(parts, channel, topic) {
  if (parts.topicArtist) return { title: parts[0], artist: parts.topicArtist };
  if (parts.length === 1) return channel && (topic || !looksLikeChannel(channel)) ? { title: parts[0], artist: channel } : null;
  if (channel) {
    const same = parts.map((part) => same_(part, channel));
    const at = same.indexOf(true);
    if (at !== -1) return { title: parts.filter((_, i) => i !== at).join(' - '), artist: channel };
    if (!topic && !looksLikeChannel(channel)) return { title: parts.join(' - '), artist: channel };
  }
  if (parts.length === 2) return { artist: parts[0], title: parts[1] };
  return null;
}

function splitDashes(text) {
  const [first, ...rest] = text.split(DASH).map((part) => part.trim()).filter(Boolean);
  if (first === undefined) return [];
  const at = rest.findIndex((part) => /^topic$/i.test(part));
  const kept = rest.filter((part) => !VERSION.test(part) && !/^topic$/i.test(part));
  const parts = [first, ...kept];
  if (at > 0 && kept.length === 1) parts.topicArtist = kept[0];
  return parts;
}

function stripBrackets(text) {
  return text
    .replace(/[([\u3010\uff3b]([^()[\]\u3010\u3011\uff3b\uff3d]*)[)\]\u3011\uff3d]/g, (whole, inner) => {
      const body = inner.trim();
      return JUNK.test(body) || VERSION.test(body) || /^(?:feat|ft|featuring|with|prod)\b/i.test(body) ? ' ' : whole;
    })
    .replace(FEAT, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function finishTitle(text) {
  const title = stripBrackets(tidy(text)).replace(TRAILING_JUNK, '').replace(/[\s\-\u2013\u2014|:,]+$/, '').trim();
  return title.length > 0 && title.length <= MAX_LENGTH ? title : null;
}

function cleanArtist(value) {
  let artist = tidy(value);
  artist = artist.replace(/\s+[-\u2013\u2014]\s+topic$/i, '').replace(/(?<=\S)vevo$/i, '').replace(/\s+vevo$/i, '').trim();
  if (!artist || artist.length > MAX_ARTIST || GENERIC_ARTIST.test(artist)) return null;
  return artist;
}

function isTopic(value) {
  return /[-\u2013\u2014]\s*topic\s*$/i.test(tidy(value)) || /vevo\s*$/i.test(tidy(value));
}

function looksLikeChannel(name) {
  return CHANNEL_WORDS.test(name);
}

function same_(a, b) {
  return squash(a) === squash(b) && squash(a) !== '';
}

function squash(text) {
  return String(text).normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
}

function tidy(value) {
  if (typeof value !== 'string') return '';
  return value.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, MAX_LENGTH * 2);
}

function escapeRegex(text) {
  return text.replace(/[.*+?^${}()|[\]\\\/]/g, '\\$&');
}
