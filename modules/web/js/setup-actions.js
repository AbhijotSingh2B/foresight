// What each button in the guided setup sends. The server names the buttons (`setup-checks.js`); the page turns an id
// into messages, so a server line can never make the page send something it did not mean to.

/** Buttons a phone cannot press: the server ignores these from a phone. */
const PC_ONLY = new Set(['scan', 'recheck', 'make-shortcuts', 'delay-off', 'reconnect', 'delay-on', 'genre-on', 'genre-off', 'airplay-on', 'phone-on', 'phone-off', 'phone-pin-on', 'phone-pin-off']);

export const isPcOnly = (id) => PC_ONLY.has(id) || id.startsWith('speaker:');

/** True when an item's buttons can all be pressed from this page. */
export const usable = (item, isPhone) => !isPhone || !(item.needsPc || item.actions.some((a) => isPcOnly(a.id)));

/** Messages for one button. `context` is { count, seconds } (the LEDs WLED reported and the Delayed seconds now). */
export function messagesFor(id, context = {}) {
  const [name, arg] = id.split(':');
  switch (name) {
    case 'scan': return [{ type: 'setupScan' }];
    case 'recheck': return [{ type: 'setupRecheck' }];
    case 'reconnect': return [{ type: 'reconnectDdp' }];
    case 'make-shortcuts': return [{ type: 'setupShortcuts' }];
    case 'delay-off': return [{ type: 'delay', on: false, seconds: context.seconds || 1.5 }];
    case 'output-off': return [{ type: 'output', on: false }];
    case 'output-on': return [{ type: 'output', on: true }];
    case 'delay-on': return [{ type: 'delay', on: true, seconds: context.seconds || 1.5 }];
    case 'genre-on': return [{ type: 'genreLookup', on: true }, { type: 'setupAnswer', id: 'genre' }];
    case 'genre-off': return [{ type: 'genreLookup', on: false }, { type: 'setupAnswer', id: 'genre' }];
    case 'airplay-on': return [{ type: 'airplay', on: true }, { type: 'setupAnswer', id: 'airplay' }];
    case 'phone-on': return [{ type: 'phone', on: true }, { type: 'setupAnswer', id: 'phone' }];
    case 'phone-pin-on': return [{ type: 'phonePin', on: true }];
    case 'phone-pin-off': return [{ type: 'phonePin', on: false }];
    case 'phone-off': return [{ type: 'phone', on: false }];
    case 'answer': return ['strip', 'speakers', 'genre', 'phone', 'airplay', 'launcher'].includes(arg) ? [{ type: 'setupAnswer', id: arg }] : [];
    case 'speaker': return [{ type: 'setupSpeaker', kind: arg }];
    case 'power': return Number(arg) >= 200 ? [{ type: 'powerLimit', milliamps: Number(arg) }] : [];
    case 'perMetre': {
      const perMetre = Number(arg);
      const metres = Math.min(5, Math.max(1, Math.round((context.count || perMetre) / perMetre)));
      return [{ type: 'previewStrip', perMetre, metres }, { type: 'setupAnswer', id: 'strip' }];
    }
    default: return [];
  }
}

/** The line above the checklist. */
export function progressText(setup) {
  if (!setup) return 'Checking.';
  const { remaining, problems } = setup;
  if (problems) return `${problems} thing${problems === 1 ? '' : 's'} to fix${remaining > problems ? `, ${remaining - problems} to choose` : ''}.`;
  if (remaining) return `${remaining} thing${remaining === 1 ? '' : 's'} left to choose. Nothing is broken.`;
  return 'Everything is set up.';
}

/** The short nudge on the Use page, or '' when nothing needs the owner (once setup is finished only problems count). */
export function nudgeText(setup) {
  if (!setup) return '';
  if (setup.problems) return `Setup found ${setup.problems} thing${setup.problems === 1 ? '' : 's'} to fix.`;
  if (!setup.done && setup.remaining) return 'Setup is not finished.';
  return '';
}

const clock = (ms) => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });

/** A line under an item's buttons that proves a press did something: when the last check ran, or what the shortcut maker did. */
export function noteFor(item, setup) {
  if (item.id === 'launcher' && setup?.shortcuts?.message) return setup.shortcuts.message;
  if (item.actions.some((a) => a.id === 'recheck') && setup?.checkedAt) return `Last checked ${clock(setup.checkedAt)}.`;
  return '';
}
