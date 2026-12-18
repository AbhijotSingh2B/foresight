import { scoreGenres } from './genres.js';
import { SoundTracker } from './sound.js';
import { WEIGHTS as W } from './weights.js';

export const SYSTEM_IDS = ['concert', 'legacy', 'drums', 'club', 'flow'];
const MOODS = ['calm', 'groove', 'build', 'drop'];
// What was heard, as it reads after "R&B and ..." (WITH) or on its own (ALONE).
const WITH = { drums: 'strong drums', club: 'a steady club beat', flow: 'calm sound', concert: 'big build-ups', legacy: 'a lively groove' };
const ALONE = { drums: 'strong drums', club: 'steady club beat', flow: 'calm sound', concert: 'big build-ups', legacy: 'lively groove' };
const SOFT = { with: 'a soft groove', alone: 'soft groove' };
const BACK = { groove: 'groove is back', build: 'build-up', drop: 'drop' };
const NO_GENRES = scoreGenres({});
const finite = Number.isFinite;

// Evidence in, { system, reason, changed } out. All time comes from update().
export class Picker {
  constructor() {
    this.sound = new SoundTracker();
    this.newSong();
  }

  newSong() {
    this.sound.reset();
    this.genres = NO_GENRES;
    this.main = 'concert';
    this.active = 'concert';
    this.reason = 'not sure yet';
    this.decided = false;
    this.lastChange = null;
    this.partMood = null;
    this.cand = null;
    this.candSince = 0;
    this.pendingUntil = -Infinity;
    this.sectionSeen = false;
    this.calmFor = 0;
    this.calmMode = false;
    this.prevBar = null;
    this.last = null;
    this.scores = this.totals();
  }

  setGenres(genres) {
    this.genres = scoreGenres(genres ?? {});
  }

  hear(event) {
    if (event?.type === 'section') this.sectionSeen = true;
    else this.sound.hear(event);
  }

  totals() {
    const sound = this.sound.scores();
    const out = {};
    for (const id of SYSTEM_IDS) {
      out[id] = W.genre * this.genres.scores[id] + W.sound * sound[id] + (id === 'concert' ? W.concertPrior : 0);
    }
    return { totals: out, sound };
  }

  best(totals) {
    return SYSTEM_IDS.reduce((a, b) => (totals[b] > totals[a] ? b : a));
  }

  reasonFor(id, sound) {
    const name = this.genres.top[id];
    const genre = name && W.genre * this.genres.scores[id] >= W.minGenre;
    const heard = sound[id] >= W.minSound;
    const soft = id === 'flow' && this.sound.softFlow;
    if (genre && heard) return `${name} and ${soft ? SOFT.with : WITH[id]}`;
    if (genre) return name;
    return heard ? (soft ? SOFT.alone : ALONE[id]) : 'not sure yet';
  }

  // One short line of feature numbers (never audio) saying why Auto chose what it did.
  explain() {
    const f = this.sound.features;
    if (!f) return 'no sound features yet';
    const n = (x) => (x == null ? '-' : Number(x).toFixed(2));
    const feat = ['steady', 'gap', 'fit', 'kr', 'strong', 'groove', 'calm', 'softGroove', 'lock'].map((k) => `${k} ${n(f[k])}`).join(', ');
    const tot = Object.entries(this.scores.totals).map(([id, v]) => `${id} ${n(v)}`).join(', ');
    return `${feat}; scores ${tot}`;
  }

  result(changed, kind = null) {
    return { system: this.active, reason: this.reason, changed, kind, scores: { ...this.scores.totals } };
  }

  move(system, reason, kind, t) {
    this.active = system;
    this.reason = reason;
    this.lastChange = t;
    return this.result(system !== this.previous, kind);
  }

  update(u = {}) {
    const t = u.time;
    this.previous = this.active;
    if (!finite(t)) return this.result(false);
    const dt = this.last == null ? 0 : t - this.last;
    const heard = this.sound.update(u);
    if (this.last == null || t > this.last) this.last = t;
    if (u.moment === 'silence' || dt <= 0) return this.result(false);
    if (dt > W.maxGap) this.cand = null, this.calmFor = 0;
    const mood = MOODS.includes(u.moment) ? u.moment : null;
    this.trackParts(mood, t, dt);
    this.scores = this.totals();
    const blocked = this.blocked(u, mood);
    if (this.calmMode && mood && mood !== 'calm') return this.comeBack(mood, t);
    if (!this.decided) return this.firstChoice(u, t, blocked && u.strobing === true);
    if (!heard || blocked) return this.result(false);
    return this.afterFirst(mood, t);
  }

  blocked(u, mood) {
    const drop = finite(u.dropIn) && u.dropIn <= W.dropBlock && u.dropIn >= -1;
    return u.strobing === true || mood === 'build' || (finite(u.build) && u.build > W.buildBlock) || drop;
  }

  trackParts(mood, t, dt) {
    if (this.sectionSeen) { this.pendingUntil = t + W.partWindow; this.sectionSeen = false; }
    if (!mood) return;
    this.calmFor = mood === 'calm' ? this.calmFor + dt : 0;
    if (mood !== this.cand) { this.cand = mood; this.candSince = t; return; }
    if (t - this.candSince < W.partHold || mood === this.partMood) return;
    if (this.partMood !== null) this.pendingUntil = t + W.partWindow;
    this.partMood = mood;
  }

  firstChoice(u, t, strobing) {
    const heard = this.sound.heard;
    const bar = finite(u.beat) ? Math.floor(u.beat / 4) : null;
    const newBar = bar !== null && this.prevBar !== null && bar !== this.prevBar;
    this.prevBar = bar;
    const ready = heard >= W.firstAfter && (u.locked === true || heard >= W.firstUnlockedAfter);
    if (!ready || strobing || !(newBar || bar === null || heard >= W.firstLatest)) return this.result(false);
    this.decided = true;
    const { totals } = this.scores;
    const top = this.best(totals);
    const id = totals[top] >= totals.concert + W.margin ? top : 'concert';
    this.main = id;
    return this.move(id, this.reasonFor(id, this.scores.sound), 'first', t);
  }

  afterFirst(mood, t) {
    const free = t - this.lastChange >= W.partGap;
    if (!this.calmMode && free && t <= this.pendingUntil) {
      this.pendingUntil = -Infinity;
      const { totals, sound } = this.scores;
      const id = this.best(totals);
      if (id !== this.main && totals[id] >= totals[this.main] + W.margin) {
        this.main = id;
        return this.move(id, this.reasonFor(id, sound), 'part', t);
      }
    }
    if (!this.calmMode && free && mood === 'calm' && this.calmFor >= W.calmFor && this.main !== 'flow') {
      this.calmMode = true;
      return this.move('flow', 'calm part', 'calm', t);
    }
    return this.result(false);
  }

  comeBack(mood, t) {
    this.calmMode = false;
    return this.move(this.main, BACK[mood], 'return', t);
  }
}
