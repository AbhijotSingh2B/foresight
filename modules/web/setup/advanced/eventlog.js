import { $ } from '../../core/dom.js';
import { copyText } from '../../core/copy.js';

const SHOWN = 600;

// The lines are already here when Copy is pressed: Safari only allows copying inside the tap itself.
export function createEventLog() {
  const box = $('log-text');
  const button = $('log-copy');
  let lines = [];
  let resetTimer = null;

  function paint() {
    const atEnd = box.scrollHeight - box.scrollTop - box.clientHeight < 24;
    box.value = lines.join('\n');
    if (atEnd) box.scrollTop = box.scrollHeight;
  }

  button.addEventListener('click', async () => {
    const now = ['bpm', 'moment', 'effect-name', 'esp-status', 'sound-status', 'current-value'].map((id) => $(id).textContent).filter(Boolean);
    const ok = await copyText(`Light show log\nNow: ${now.join(' | ')}\n\n${lines.join('\n')}\n`);
    button.textContent = ok ? 'Copied' : 'Could not copy';
    clearTimeout(resetTimer);
    resetTimer = setTimeout(() => { button.textContent = 'Copy log'; }, 2000);
  });

  return {
    reset(next) {
      lines = [...(next ?? [])].slice(-SHOWN);
      paint();
      box.scrollTop = box.scrollHeight;
    },
    add(line) {
      lines.push(line);
      if (lines.length > SHOWN) lines.shift();
      paint();
    },
  };
}
