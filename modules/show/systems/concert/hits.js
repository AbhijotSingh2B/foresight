import { clamp01, smoothstep } from '../../util.js';

export const HIT_LENGTH = 1.5;

const FLAME_TRAVEL = 0.16;
const SOFT_EDGE = 0.18;

/** Whole strip white, melting into the song's colour. Returns { white, level } for the whole strip. */
export function bloom(age, size, gentle) {
  const attack = gentle ? 0.15 : 0.03;
  const rise = clamp01((age + 0.025) / attack);
  const since = Math.max(0, age - attack);
  return { white: size * rise * Math.exp(-since / 0.1), level: size * rise * Math.exp(-since / 0.45) };
}

/** Accent colour shooting from the centre (dist 0) to the ends (dist 1), then dying down. */
export function flame(age, size, dist) {
  const reach = (1 + SOFT_EDGE) * Math.pow(clamp01((age + 0.025) / FLAME_TRAVEL), 0.6);
  const lit = 1 - smoothstep(reach - SOFT_EDGE, reach, dist);
  return size * lit * Math.exp(-Math.max(0, age - FLAME_TRAVEL) / 0.3);
}

const ORDER = ['flame', 'ladder', 'bloom'];

/** The next kind of hit in turn, never the same as the last one. */
export function nextHit(last, allowed) {
  const from = ORDER.indexOf(last);
  for (let step = 1; step <= ORDER.length; step++) {
    const kind = ORDER[(from + step + ORDER.length) % ORDER.length];
    if (kind !== last && allowed.includes(kind)) return kind;
  }
  return allowed[0];
}
