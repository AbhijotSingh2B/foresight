// In Delayed mode a pause or a skip happens in the player at once, but is heard, and lit, a few seconds later.
// This sees such a change and works out how long is left; index.js shows it.

const JUMP_SECONDS = 3; // players report their position loosely; a smaller step is not a jump

/** Whether the music was changed between two looks at the player, `seconds` apart: another song, a pause, or a jump. */
export function changed(before, after, seconds) {
  if (!before || !after) return false;
  const was = before.playing !== false;
  if (before.key !== after.key || was !== (after.playing !== false)) return true;
  if (!Number.isFinite(before.elapsed) || !Number.isFinite(after.elapsed)) return false;
  return Math.abs(after.elapsed - before.elapsed - (was ? seconds : 0)) > JUMP_SECONDS;
}

/** The newest change that has not been heard yet. Times are in ms. */
export class Waiting {
  #change = null;

  /** A button on this page was pressed. */
  press(now, delaySeconds) {
    this.#start(now, delaySeconds, true);
  }

  /**
   * The player changed. The sound is late by the delay from here on, not from the press: a player that was slow to act
   * on the press makes that wait longer. Any other change starts a new wait.
   */
  see(now, delaySeconds) {
    const last = this.#change;
    if (last?.unconfirmed && this.view(now)) Object.assign(last, { lasts: now - last.at + delaySeconds * 1000, unconfirmed: false });
    else this.#start(now, delaySeconds, false);
  }

  clear() {
    this.#change = null;
  }

  /** `{ text, share }`, share going from 0 to 1 as the change arrives, or null when nothing is on its way. */
  view(now) {
    const change = this.#change;
    const left = change ? change.at + change.lasts - now : 0;
    return left > 0 ? { text: `Reaches you in ${Math.ceil(left / 1000)} s`, share: 1 - left / change.lasts } : null;
  }

  #start(now, delaySeconds, unconfirmed) {
    if (delaySeconds > 0) this.#change = { at: now, lasts: delaySeconds * 1000, unconfirmed };
  }
}
