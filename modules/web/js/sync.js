import { same } from './format.js';

const clock = () => performance.now();
// Browsers refuse setTimeout when it is called as a method of another object, so it is wrapped.
const startTimer = (fn, ms) => setTimeout(fn, ms);
const stopTimer = (id) => clearTimeout(id);

// Sends merged patches at most once per `interval` ms: first change goes out at once, the rest are coalesced.
export class BatchSender {
  constructor(send, { interval = 67, now = clock, setTimer = startTimer, clearTimer = stopTimer } = {}) {
    this.send = send;
    this.interval = interval;
    this.now = now;
    this.setTimer = setTimer;
    this.clearTimer = clearTimer;
    this.pending = {};
    this.timer = null;
    this.lastSent = -Infinity;
  }

  push(patch) {
    Object.assign(this.pending, patch);
    if (this.timer !== null) return;
    const wait = this.lastSent + this.interval - this.now();
    if (wait <= 0) this.flush();
    else this.timer = this.setTimer(() => this.flush(), wait);
  }

  flush() {
    if (this.timer !== null) this.clearTimer(this.timer);
    this.timer = null;
    if (Object.keys(this.pending).length === 0) return;
    const patch = this.pending;
    this.pending = {};
    this.lastSent = this.now();
    this.send(patch);
  }
}

// Remembers what the user just set so a slightly older value from the server cannot yank a control back.
export class SettingSync {
  constructor({ holdMs = 1500, now = clock } = {}) {
    this.holdMs = holdMs;
    this.now = now;
    this.edits = new Map();
  }

  edit(key, value) {
    this.edits.set(key, { value, until: this.now() + this.holdMs });
  }

  merge(incoming) {
    const accepted = {};
    for (const [key, value] of Object.entries(incoming)) {
      const edit = this.edits.get(key);
      if (edit && this.now() < edit.until && !same(edit.value, value)) continue;
      this.edits.delete(key);
      accepted[key] = value;
    }
    return accepted;
  }
}
