import { WEIGHTS as W } from './weights.js';

const clamp = (x, a = 0, b = 1) => (x < a ? a : x > b ? b : x);
const fin = Number.isFinite;
const near = (x, to, tol) => Math.abs(x - to) <= to * tol;

// Turns listen events and moments into 0..1 sound scores per system.
// Counts decay slowly (about 32 beats), so an intro does not decide the song.
export class SoundTracker {
  constructor() { this.reset(); }

  reset() {
    this.last = null;
    this.heard = 0;
    this.tau = 16;
    this.p = null;
    this.n = { kick: 0, snare: 0, hat: 0, fill: 0 };
    this.str = { s: 0, w: 0 };
    this.kicks = [];
    this.mood = { calm: 0, groove: 0, total: 0 };
    this.buildA = 0;
    this.dropA = 0;
    this.lastDrop = -1e9;
    this.armed = true;
    this.prevMoment = null;
    this.vocal = { s: 0, w: 0 };
    this.energy = { s: 0, w: 0 };
  }

  hear(e) {
    if (!e || typeof e.type !== 'string') return;
    const t = fin(e.time) ? e.time : this.last ?? 0;
    const s = clamp(fin(e.strength) ? e.strength : 0.5);
    const hit = (key) => { this.n[key] += 1; this.str.s += s; this.str.w += 1; };
    if (e.type === 'kick') {
      if (t - (this.kicks.at(-1) ?? -1e9) < 0.1) return;
      hit('kick');
      this.kicks.push(t);
      if (this.kicks.length > 24) this.kicks.shift();
    } else if (e.type === 'snare' || e.type === 'clap') hit('snare');
    else if (e.type === 'hat') this.n.hat += 1;
    else if (e.type === 'fill') this.n.fill += 1;
    else if (e.type === 'drop') this.noteDrop(t);
  }

  noteDrop(t) {
    if (t - this.lastDrop < 6) return;
    this.lastDrop = t;
    this.dropA += 1;
  }

  // Returns true when this step counted as heard sound.
  update(u) {
    const t = u.time;
    if (!fin(t)) return false;
    const dt = this.last == null ? 0 : t - this.last;
    if (this.last == null || t > this.last) this.last = t;
    if (u.moment === 'silence' || dt <= 0 || dt > W.maxGap) return false;
    this.setTempo(u);
    const f = Math.exp(-dt / this.tau);
    for (const k of Object.keys(this.n)) this.n[k] *= f;
    this.str.s *= f; this.str.w *= f;
    const g = Math.exp(-dt / W.moodTau);
    this.mood.calm *= g; this.mood.groove *= g; this.mood.total *= g;
    this.mood.total += dt;
    if (u.moment === 'calm') this.mood.calm += dt;
    else if (u.moment === 'groove' || u.moment === 'build' || u.moment === 'drop') this.mood.groove += dt;
    const h = Math.exp(-dt / W.buildTau);
    this.buildA *= h; this.dropA *= h;
    this.average(this.vocal, u.vocals, dt, g);
    this.average(this.energy, u.energy, dt, g);
    this.edges(u, t);
    this.heard += dt;
    return true;
  }

  setTempo(u) {
    const raw = fin(u.period) && u.period > 0 ? u.period : fin(u.bpm) && u.bpm > 0 ? 60 / u.bpm : null;
    this.p = u.locked === true && raw && raw >= 0.25 && raw <= 1.6 ? raw : null;
    this.tau = clamp(W.beats * (this.p ?? 0.5), W.tauMin, W.tauMax);
  }

  average(acc, v, dt, g) {
    if (!fin(v)) return;
    acc.s = acc.s * g + clamp(v) * dt;
    acc.w = acc.w * g + dt;
  }

  edges(u, t) {
    if (fin(u.build)) {
      if (u.build >= 0.6 && this.armed) { this.buildA += 1; this.armed = false; }
      if (u.build < 0.3) this.armed = true;
    }
    if (u.moment === 'drop' && this.prevMoment !== 'drop') this.noteDrop(t);
    this.prevMoment = u.moment ?? null;
  }

  // Share of recent kick gaps close to the middle gap, with that gap, or null when unknown.
  kickPulse() {
    const gaps = [];
    for (let i = Math.max(1, this.kicks.length - 16); i < this.kicks.length; i++) {
      const d = this.kicks[i] - this.kicks[i - 1];
      if (d < 2.5) gaps.push(d);
    }
    if (gaps.length < W.regularNeeded) return null;
    const m = [...gaps].sort((a, b) => a - b)[gaps.length >> 1];
    return { m, reg: gaps.filter((d) => near(d, m, 0.12)).length / gaps.length };
  }

  // A kick on the beat, on every beat or every other beat (the tempo may be doubled), at a club pace.
  pulseFit(m) {
    if (m < 0.34 || m > 0.8) return 0.25;
    if (!this.p) return m >= 0.36 && m <= 0.64 ? 0.7 : 0.4;
    const r = m / this.p;
    if (near(r, 1, 0.2)) return 1;
    return near(r, 0.5, 0.2) || near(r, 2, 0.2) ? 0.8 : 0.4;
  }

  scores() {
    const norm = Math.max(0.15, 1 - Math.exp(-this.heard / this.tau));
    const pe = this.p ?? 0.5;
    const per = (x) => (x / this.tau / norm) * pe;
    const kr = per(this.n.kick), sr = per(this.n.snare), hr = per(this.n.hat);
    const total = this.mood.total || 1;
    const calm = clamp(this.mood.calm / total);
    const groove = clamp(this.mood.groove / total);
    const pulse = this.kickPulse();
    const strict = pulse ? clamp((pulse.reg - 0.5) / 0.4) : 0;
    // A locked beat at a house pace in a groove, with kicks mostly on the beat, is house even when the
    // kicks are soft, late or missed (shakers and percussion hide them from the detector).
    const [b0, b1] = W.houseBpm;
    const pace = this.p ? 60 / this.p : pulse ? 60 / pulse.m : 0;
    const house = pace >= b0 && pace <= b1 ? 1 : 0;
    const loose = pulse && (!this.p || this.pulseFit(pulse.m) >= 0.8) ? clamp((pulse.reg - W.looseFrom) / W.looseSpan) : 0;
    const avg0 = this.str.w > 0.5 ? this.str.s / this.str.w : 0.5;
    const strong0 = clamp((avg0 - W.strongFrom) / W.strongSpan);
    // Many soft kicks at a house gap in a groove are house even when the tempo is read wrong and gaps do not fit it.
    const busy = pulse && pulse.m >= W.busyGap[0] && pulse.m <= W.busyGap[1] ? clamp((kr - W.busyFrom) / 0.3) * groove * (1 - calm) * (1 - strong0) : 0;
    const steady = Math.max(strict, W.looseTrust * house * groove * (1 - calm) * loose, W.busyTrust * busy);
    const avg = this.str.w > 0.5 ? this.str.s / this.str.w : 0.5;
    const strong = clamp((avg - W.strongFrom) / W.strongSpan);
    const density = kr + sr + 0.25 * hr;
    const seen = this.n.kick + this.n.snare + this.n.hat;
    const rhythmSeen = seen > 0.5;

    const [t0, t1] = W.clubTempo;
    // Before the tempo locks, kicks steadily at a house gap are trusted as the beat.
    const gapHouse = !this.p && house && steady > 0.5;
    const tempo = this.p ? 0.5 + 0.5 * clamp((60 / this.p - t0) / (t1 - t0)) : gapHouse ? 1 : 0.8;
    const conf = this.p || gapHouse ? 1 : W.unlockedTrust;
    const fit = pulse ? (gapHouse ? 1 : Math.max(this.pulseFit(pulse.m), busy > 0 ? 1 : 0)) : 0;
    // A very steady kick on the beat at a club pace is house even when the kicks are soft.
    const lock = steady * fit * tempo;
    const clubStrong = Math.max(strong, W.softClub * lock * lock);
    const club = pulse ? steady * fit * clamp(kr / 0.4) * conf * (1 - 0.6 * calm) * tempo * (0.3 + 0.7 * clubStrong) : 0;
    const irregular = pulse ? 1 - steady : 0.5;
    const drums = clamp(density / 2) * (0.3 + 0.7 * irregular) * (0.15 + 0.85 * strong) * conf + 0.1 * clamp(this.n.fill / 2);
    // Many kicks at once is not a soft groove: it needs calm or a low kick rate.
    const softGroove = groove * (1 - Math.max(strong, lock * lock)) * clamp(seen / 4) * Math.max(calm, 1 - clamp((kr - W.busyFrom) / 0.4));
    let flow = 0.65 * calm + 0.35 * (rhythmSeen ? 1 - clamp(density) : 0.5) + 0.8 * softGroove;
    if (this.vocal.w > 2) flow += 0.15 * (this.vocal.s / this.vocal.w) * calm;
    if (this.energy.w > 2) flow += 0.1 * (1 - this.energy.s / this.energy.w) * calm;
    const concert = 1 - Math.exp(-(W.buildPoints * this.buildA + W.dropPoints * this.dropA));
    const legacy = groove * 0.9 * (0.3 + 0.7 * strong) * (1 - Math.max(club, flow, 0.8 * drums)) * clamp(seen / 4);
    this.softFlow = calm < 0.5;
    this.features = { steady, gap: pulse?.m ?? null, fit, kr, strong, groove, calm, softGroove, lock };
    return {
      concert, legacy: clamp(legacy), drums: clamp(drums), club: clamp(club), flow: clamp(flow),
    };
  }
}
