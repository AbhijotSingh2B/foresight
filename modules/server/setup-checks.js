// The guided setup's checklist: pure functions, so every sentence is tested without a PC, a strip or Windows.
// Each item says what is wrong in one line and offers the buttons that fix it. `actions` are ids that the page
// maps to messages (web/setup/guide/actions.js); nothing here changes anything.

/** Choices the owner answers once; kept in settings.json as `setup.answered`. */
export const ANSWER_IDS = ['strip', 'speakers', 'genre', 'phone', 'airplay', 'launcher'];
export const SPEAKER_KINDS = {
  wired: { label: 'Wired or PC speakers', ms: 0 },
  bluetooth: { label: 'Bluetooth speaker', ms: 200 },
  tv: { label: 'TV, soundbar or AirPlay speaker', ms: 300 },
};
export const POWER_CHOICES = [
  { id: 'power:1000', label: '1 A supply', milliamps: 1000 },
  { id: 'power:2000', label: '2 A supply', milliamps: 2000 },
  { id: 'power:3000', label: '3 A or more', milliamps: 3000 },
];

const REG_VALUE = /^\s*Value\s+REG_\w+\s+(\S+)/im;

/** 'allowed', 'denied' or 'unknown' from the text `reg query ... /v Value` prints; a missing key is unknown. */
export function parseConsent(text) {
  const found = REG_VALUE.exec(String(text ?? ''));
  if (!found) return 'unknown';
  return /^deny$/i.test(found[1]) ? 'denied' : /^allow$/i.test(found[1]) ? 'allowed' : 'unknown';
}

/** Denied anywhere wins: the user switch, the desktop-apps switch, or the device-wide switch. */
export function combineConsent(values) {
  if (values.includes('denied')) return 'denied';
  return values.includes('allowed') ? 'allowed' : 'unknown';
}

const item = (id, group, status, title, line, actions = [], extra = {}) => ({ id, group, status, title, line, actions, ...extra });
const act = (id, label) => ({ id, label });

/** Everything the page needs for the strip card: the LED count read from WLED and the length it implies. */
function stripItem({ wled, previewStrip, setup, scan }) {
  const answered = setup.answered;
  if (!wled?.connected) {
    const found = scan?.found?.length;
    const line = scan?.running
      ? 'Looking for it on your Wi-Fi. This takes about ten seconds.'
      : found
        ? 'Pick your ESP32 from the list below.'
        : 'No ESP32 found. Check that it is powered and on the same Wi-Fi as this PC, then press Find my ESP32.';
    return item('strip', 'device', 'problem', 'LED strip (ESP32)', line, scan?.running ? [] : [act('scan', 'Find my ESP32')], { needsPc: true });
  }
  const count = wled.count || 0;
  const perMetre = previewStrip?.perMetre ?? 30;
  const metres = Math.round((count / perMetre) * 10) / 10;
  const read = `${wled.name || 'ESP32'} at ${wled.host}: ${count} LEDs (read from WLED), about ${metres} m at ${perMetre} per metre.`;
  if (!answered.includes('strip')) {
    return item('strip', 'device', 'todo', 'LED strip (ESP32)', `${read} How dense is your strip?`, [30, 60, 96, 144].map((n) => act(`perMetre:${n}`, `${n} per metre`)), { choice: 'perMetre' });
  }
  return item('strip', 'device', 'ok', 'LED strip (ESP32)', read, [act('scan', 'Find another')], { needsPc: true });
}

function sendItem({ wled }) {
  if (!wled?.connected) return null;
  if (!wled.output) return item('send', 'device', 'todo', 'Send the show to the strip', 'The strip is found but the show is not being sent to it.', [act('output-on', 'Send the show to the strip')]);
  if (wled.override || !wled.live) {
    return item('send', 'device', 'problem', 'Send the show to the strip', 'The ESP32 is not taking the show (WLED or an app is overriding it).', [act('reconnect', 'Reconnect DDP')], { needsPc: true });
  }
  return item('send', 'device', 'ok', 'Send the show to the strip', 'The ESP32 is receiving the show.', [act('output-off', 'Stop streaming')]);
}

function powerItem({ power, wled }) {
  const device = power?.device || wled?.maxMilliamps || 0;
  const ours = power?.limit || 0;
  if (ours > 0) return item('power', 'device', 'ok', 'Power limit', `The show keeps the strip under ${ours} mA.`);
  if (wled?.connected && wled.maxMilliamps > 0) return item('power', 'device', 'ok', 'Power limit', `WLED already limits the strip to ${wled.maxMilliamps} mA. Nothing to do.`);
  return item('power', 'device', 'todo', 'Power limit', `No limit is set${device ? '' : ' and WLED has none either'}. What is the strip's power supply rated for?`, POWER_CHOICES.map((c) => act(c.id, c.label)), { choice: 'power' });
}

function soundItems({ audio, mic, speakers, delay }) {
  const out = [];
  const cable = Boolean(speakers?.cable) && !/isn't installed/i.test(delay?.problem ?? '');
  if (mic === 'denied' && (cable || audio?.ok === false)) {
    out.push(item('mic', 'sound', 'problem', 'Windows microphone privacy',
      'Windows is blocking microphone access, so the cable returns silence and the lights stay dark. In Windows Settings, Privacy & security, Microphone: turn on Microphone access and Let desktop apps access your microphone, then press Check again.',
      [act('recheck', 'Check again')], { needsPc: true, link: 'ms-settings:privacy-microphone', linkLabel: 'Open Windows microphone settings' }));
  } else if (mic === 'allowed') {
    out.push(item('mic', 'sound', 'ok', 'Windows microphone privacy', 'Windows allows the show to listen.'));
  }
  if (audio && !audio.ok) {
    out.push(item('hear', 'sound', 'problem', 'Hearing the PC', audio.message || 'The show cannot hear the PC. Check the Windows output device, then restart the show.', [act('recheck', 'Check again')], { needsPc: true }));
  } else if (audio?.ok) {
    out.push(item('hear', 'sound', 'ok', 'Hearing the PC', audio.device ? `Hearing ${audio.device}.` : 'Hearing the PC.'));
  }
  if (!cable) {
    out.push(item('cable', 'sound', 'todo', 'VB-CABLE',
      'VB-CABLE is not installed. The show works without it, but the sound cannot be held back to meet the lights, and the speaker timing below does nothing.', [act('recheck', 'Check again')], { optional: true, needsPc: true }));
    return out;
  }
  out.push(item('cable', 'sound', 'ok', 'VB-CABLE', 'Found. The show can delay the sound to line it up with the lights.'));
  if (delay?.problem && /nothing is playing into cable/i.test(delay.problem)) {
    out.push(item('route', 'sound', 'problem', 'Send your music to CABLE Input', 'Nothing is playing into CABLE Input. In Windows Settings, System, Sound, Volume mixer, set Spotify or your browser to CABLE Input.', [act('delay-off', 'Turn Delayed mode off')], { needsPc: true }));
  } else if (/output muted/i.test(delay?.problem ?? '')) {
    out.push(item('route', 'sound', 'problem', 'Unmute CABLE Output', `${delay.problem} Press Win+R, type mmsys.cpl, open Recording, double-click CABLE Output, then Levels. If it stays silent after unmuting, stop and start the Audio helper.`, [act('recheck', 'Check again')], { needsPc: true }));
  } else if (delay?.problem) {
    out.push(item('route', 'sound', 'problem', 'Delayed mode', delay.problem, [act('delay-off', 'Turn Delayed mode off'), act('recheck', 'Check again')], { needsPc: true }));
  } else if (!delay?.on) {
    out.push(item('route', 'sound', 'todo', 'Delayed mode', 'Delayed mode is off. Turn it on (recommended) so the lights know what is coming, then send your music to CABLE Input.', [act('delay-on', 'Turn on Delayed mode')]));
  } else if (!delay.ready || !(delay.active > 0)) {
    out.push(item('route', 'sound', 'todo', 'Delayed mode', 'Getting ready. Play something to CABLE Input.'));
  } else {
    out.push(item('route', 'sound', 'ok', 'Delayed mode', `On, ${delay.seconds} s, from ${delay.input || 'CABLE Output'}.`));
  }
  return out;
}

function speakerItem({ speakers, setup, delay, timing }) {
  const first = speakers?.list?.[0];
  const kind = setup.speakerKind;
  const kinds = Object.entries(SPEAKER_KINDS).map(([id, k]) => act(`speaker:${id}`, k.label));
  if (first?.preset) {
    return item('speakers', 'sound', 'ok', 'Speaker timing', `Timing saved for ${first.name}: ${first.preset.seconds} s, ${first.preset.delayedMs} ms. It comes back whenever it is the first ticked speaker.`);
  }
  if (kind && setup.answered.includes('speakers')) {
    const ms = timing?.delayed ?? SPEAKER_KINDS[kind]?.ms ?? 0;
    return item('speakers', 'sound', 'ok', 'Speaker timing', `${SPEAKER_KINDS[kind]?.label ?? 'Speaker'}: lights ${ms} ms later in Delayed mode. Fine-tune with Sync check in Setup, Sound, then Save timing for the speaker.`, kinds);
  }
  return item('speakers', 'sound', 'todo', 'Speaker timing', 'What do you listen on? Bluetooth speakers play a little late, so the lights are held back to match.', kinds, { choice: 'speakerKind' });
}

function yesNo(id, group, setup, title, onLine, offLine, askLine, yes, no, on) {
  if (setup.answered.includes(id) || on) return item(id, group, 'ok', title, on ? onLine : offLine, [act(yes[0], yes[1])].filter(() => !on), { optional: true });
  return item(id, group, 'todo', title, askLine, [act(yes[0], yes[1]), act(no[0], no[1])], { optional: true });
}

/** The whole checklist, in the order a new user should do it. */
export function buildChecklist(input) {
  const { setup, genre, phone, airplay, local } = input;
  const items = [stripItem(input), sendItem(input), powerItem(input), ...soundItems(input), speakerItem(input)].filter(Boolean);
  items.push(yesNo('genre', 'music', setup, 'Genre lookup',
    'Looking up each song online (title and artist only, to MusicBrainz) so Auto can pick a better style.',
    'Off. Auto picks a style from the sound alone.',
    'Let the show look up each song\'s genre online? Only the title and artist are sent, to MusicBrainz.',
    ['genre-on', 'Turn on'], ['genre-off', 'Keep off'], Boolean(genre?.on) && setup.answered.includes('genre')));
  if (airplay) {
    const name = airplay.name || 'Light show';
    items.push(airplay.status === 'missing'
      ? item('airplay', 'music', 'todo', 'AirPlay from your iPhone', `The AirPlay receiver is not installed (expected at ${airplay.exe}). Skip this unless you use AirPlay.`, [act('answer:airplay', 'Skip')], { optional: true })
      : yesNo('airplay', 'music', setup, 'AirPlay from your iPhone', `On. On the iPhone: Control Center, AirPlay, ${name}.`, 'Off.', `Play music from your iPhone? Turn on the AirPlay receiver; it appears as ${name}.`, ['airplay-on', 'Turn on AirPlay'], ['answer:airplay', 'Skip'], Boolean(airplay.on)));
  }
  if (local && phone) {
    const on = Boolean(phone.on);
    items.push(on
      ? item('phone', 'music', 'ok', 'Control from a phone',
        phone.pinRequired ? `On the same Wi-Fi, open ${phone.url} and enter PIN ${phone.pin}.` : `On the same Wi-Fi, scan this QR code with the phone's camera to open the page. Nothing to type.`,
        [act('phone-off', 'Turn off'), act(phone.pinRequired ? 'phone-pin-off' : 'phone-pin-on', phone.pinRequired ? 'Turn the PIN off' : 'Ask for a PIN')],
        { optional: true, needsPc: true, ...(phone.url ? { qr: phone.url } : {}) })
      : yesNo('phone', 'music', setup, 'Control from a phone', '', 'Off.', 'Want a remote on your phone? Scan a QR code with the phone camera to open it (you can add a PIN if you want one).', ['phone-on', 'Turn on the phone remote'], ['answer:phone', 'Skip'], false));
  }
  if (local) {
    items.push(setup.answered.includes('launcher')
      ? item('launcher', 'music', 'ok', 'Start the show next time', 'Start it with the Foresight icon on the Desktop. See docs/launcher.md.', [], { optional: true })
      : item('launcher', 'music', 'todo', 'Start the show next time', 'Start the show from the Desktop icon next time, with no terminal. Press Make shortcuts to put the Foresight icon on the Desktop. It starts the show for you and can stop or restart it and each service. It does not start at login.', [act('make-shortcuts', 'Make shortcuts'), act('answer:launcher', 'Got it')], { optional: true, needsPc: true }));
  }
  // Problems first, then choices, then what is done; the order inside each stays as written.
  const rank = { problem: 0, todo: 1, ok: 2 };
  return items.map((it, i) => [it, i]).sort((a, b) => rank[a[0].status] - rank[b[0].status] || a[1] - b[1]).map(([it]) => it);
}

/** How many items still need the owner: problems, and choices not yet made (optional ones too, until answered or skipped). */
export function remaining(items) {
  return items.filter((i) => i.status !== 'ok').length;
}
