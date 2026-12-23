const MAX_QUEUED = 3;
const END_MARGIN_S = 5;

/**
 * Records the playing song's analysis frames and turns them into a song map
 * in small slices, so the show never waits for it.
 */
export class SongRefiner {
  #recorder = null;
  #key = null;
  #duration = 0;
  #lastPosition = 0;
  #playing = true;
  #jobs = [];

  constructor({ refine, memory, now = () => performance.now(), sliceMs = 3, log = () => {} }) {
    this.refine = refine;
    this.memory = memory;
    this.now = now;
    this.sliceMs = sliceMs;
    this.log = log;
  }

  get refining() {
    return this.#jobs.length > 0;
  }

  mapped(key) {
    return Boolean(this.memory?.get(key)?.map);
  }

  /** Call with NowPlaying.current whenever it changes. */
  track(song) {
    if (!song) {
      if (this.#key && this.#duration > 0 && this.#lastPosition >= this.#duration - END_MARGIN_S) {
        this.#finish();
        this.#key = null;
      }
      return;
    }
    this.#playing = song.playing !== false;
    // An advert in the middle of a song must not end that song's recording.
    if (song.clip) return;
    if (song.key !== this.#key) {
      this.#finish();
      this.#key = song.key;
    }
    this.#duration = song.duration;
  }

  /** The player jumped to another place: what was heard so far no longer lines up with positions, so start over. */
  seeked() {
    this.#recorder = null;
    this.#lastPosition = 0;
  }

  add(frame, position) {
    if (!this.#key || !this.#playing || !(this.#duration > 0) || position == null) return;
    try {
      this.#recorder ??= new this.refine.SongRecorder();
      this.#recorder.add(frame, position);
      this.#lastPosition = position;
    } catch (err) {
      this.log(`Song study failed: ${err.message}`);
      this.#recorder = null;
    }
  }

  /** Does a little work, at most about sliceMs. */
  runSlice() {
    const job = this.#jobs[0];
    if (!job) return;
    const started = this.now();
    try {
      job.steps ??= this.#steps(job);
      do {
        const step = job.steps.next();
        if (step.done) {
          this.#jobs.shift();
          if (step.value) this.memory.saveMap(job.key, step.value);
          return;
        }
      } while (this.now() - started < this.sliceMs);
    } catch (err) {
      this.#jobs.shift();
      this.log(`Song study failed: ${err.message}`);
    }
  }

  stop() {
    this.#jobs = [];
    this.#recorder = null;
  }

  #finish() {
    if (this.#recorder) {
      this.#jobs.push({ key: this.#key, recorder: this.#recorder, duration: this.#duration, steps: null });
      if (this.#jobs.length > MAX_QUEUED) this.#jobs.splice(1, 1);
    }
    this.#recorder = null;
    this.#lastPosition = 0;
  }

  #steps({ recorder, duration }) {
    const { refineSongInSteps, refineSong } = this.refine;
    if (refineSongInSteps) return refineSongInSteps(recorder, duration);
    return (function* once() {
      return refineSong(recorder, duration);
    })();
  }
}
