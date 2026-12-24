import { $, onPress, setText } from '../core/dom.js';

const NUDGE_SECONDS = 5;

/** m:ss, or h:mm:ss for long songs. */
export function clock(seconds) {
  const whole = Math.max(0, Math.floor(Number(seconds) || 0));
  const h = Math.floor(whole / 3600);
  const m = Math.floor((whole % 3600) / 60);
  const s = String(whole % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}

/** What the controls should show for state.song. */
export function transportView(song) {
  if (!song) return { show: false };
  const known = song.elapsed != null && Number.isFinite(song.elapsed) && song.duration > 0 && !song.clip;
  return {
    show: true,
    slider: known && song.seekable !== false,
    note: known && song.seekable === false ? 'This player cannot seek.' : '',
    playing: song.playing !== false,
    canNext: song.canNext !== false,
    canBack: song.canPrev !== false || (known && song.seekable !== false),
  };
}

export function createTransport({ send }) {
  const buttons = $('transport');
  const seek = $('seek');
  const scrub = $('scrub');
  const toggle = $('media-toggle');
  const next = $('media-next');
  const back = $('media-back');
  let anchor = null; // { position, at, playing, duration }
  let dragging = false;
  let shown = '';

  const positionAt = (now) => {
    if (!anchor) return 0;
    const moved = anchor.playing ? (now - anchor.at) / 1000 : 0;
    return Math.min(Math.max(anchor.position + moved, 0), anchor.duration);
  };

  // The filled part of the track, as a share of the width.
  function fill(position) {
    const share = anchor && anchor.duration > 0 ? Math.min(1, Math.max(0, position / anchor.duration)) : 0;
    seek.style.setProperty('--fill', `${(share * 100).toFixed(2)}%`);
  }

  function paint(position) {
    const left = Math.max(0, anchor.duration - Math.floor(position));
    const text = `${clock(position)}/${clock(left)}`;
    if (text === shown) return;
    shown = text;
    setText($('time-now'), clock(position));
    setText($('time-left'), `-${clock(left)}`);
    if (!dragging) seek.value = String(Math.floor(position));
    fill(position);
    seek.setAttribute('aria-valuetext', `${clock(position)} of ${clock(anchor.duration)}`);
  }

  function seekTo(seconds, now = performance.now()) {
    if (!anchor) return;
    const position = Math.min(Math.max(seconds, 0), anchor.duration);
    anchor = { ...anchor, position, at: now };
    shown = '';
    send({ type: 'media', action: 'seek', seconds: position });
    paint(position);
  }

  seek.addEventListener('input', () => {
    if (!anchor) return;
    dragging = true;
    setText($('time-now'), clock(Number(seek.value)));
    fill(Number(seek.value));
  });
  seek.addEventListener('change', () => {
    dragging = false;
    seekTo(Number(seek.value));
  });
  seek.addEventListener('keydown', (event) => {
    const step = { ArrowLeft: -NUDGE_SECONDS, ArrowDown: -NUDGE_SECONDS, ArrowRight: NUDGE_SECONDS, ArrowUp: NUDGE_SECONDS }[event.key];
    if (step === undefined) return;
    event.preventDefault();
    seekTo(positionAt(performance.now()) + step);
  });
  onPress(back, () => send({ type: 'media', action: 'back' }));
  onPress(toggle, () => send({ type: 'media', action: 'toggle' }));
  onPress(next, () => send({ type: 'media', action: 'next' }));

  return {
    seekTo,
    /** Seconds into the song now, or null when the player doesn't say. */
    get position() {
      return anchor ? positionAt(performance.now()) : null;
    },
    get canSeek() {
      return anchor !== null;
    },
    apply(state) {
      const view = transportView(state.song);
      buttons.toggleAttribute('data-idle', !view.show);
      // The seek bar keeps its place while it can't be used, so the page doesn't jump.
      scrub.toggleAttribute('data-idle', !view.slider);
      if (!view.show) {
        anchor = null;
        for (const button of [toggle, next, back]) button.disabled = true;
        seek.disabled = true;
        return;
      }
      toggle.disabled = false;
      setText($('seek-note'), view.note);
      $('seek-note').hidden = !view.note;
      seek.disabled = !view.slider;
      if (view.slider) {
        const { song } = state;
        if (!dragging) anchor = { position: song.elapsed, at: performance.now(), playing: view.playing, duration: song.duration };
        else if (anchor) anchor.duration = song.duration;
        seek.max = String(Math.floor(song.duration));
        paint(positionAt(performance.now()));
      } else {
        anchor = null;
        shown = '';
      }
      toggle.setAttribute('aria-label', view.playing ? 'Pause' : 'Play');
      toggle.dataset.playing = String(view.playing);
      next.disabled = !view.canNext;
      back.disabled = !view.canBack;
    },
    /** Called several times a second; cheap unless the shown second changed. */
    tick(now) {
      if (anchor && !dragging) paint(positionAt(now));
    },
  };
}
