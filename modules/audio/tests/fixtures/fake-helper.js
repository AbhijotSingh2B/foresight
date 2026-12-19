// Stands in for helper.py in tests. FAKE_MODE: steady | crash | split | missing-package | silent-exit | delay
const mode = process.env.FAKE_MODE;

function frame(type, payload) {
  const header = Buffer.alloc(5);
  header[0] = type;
  header.writeUInt32LE(payload.length, 1);
  return Buffer.concat([header, payload]);
}
const json = (value) => frame(1, Buffer.from(JSON.stringify(value)));
const samples = (values) => frame(2, Buffer.from(new Float32Array(values).buffer));

if (mode === 'silent-exit') process.exit(1);
if (mode === 'missing-package') {
  process.stdout.write(json({ type: 'error', message: 'PyAudioWPatch is not installed.' }), () => process.exit(3));
} else if (mode === 'split') {
  const bytes = Buffer.concat([json({ type: 'format', rate: 48000, device: 'Fake' }), samples([0.25, -0.5, 1])]);
  let at = 0;
  const timer = setInterval(() => {
    process.stdout.write(bytes.subarray(at, at + 3));
    at += 3;
    if (at >= bytes.length) clearInterval(timer);
  }, 5);
} else if (mode === 'delay') {
  // Answers every delay command with a report that echoes what it was told, so tests can see the commands.
  process.stdout.write(json({ type: 'format', rate: 48000, device: 'Fake' }));
  process.stdout.write(json({ type: 'delay', ready: true, input: 'CABLE Output', output: 'Speakers', problem: '' }));
  process.stdout.write(json({ type: 'glitches', seconds: 10, underruns: 2, dropped: 5, deviceUnderflows: 1, inputOverflows: 0 }));
  let pending = '';
  process.stdin.on('data', (chunk) => {
    pending += chunk;
    let at;
    while ((at = pending.indexOf('\n')) >= 0) {
      const line = pending.slice(0, at);
      pending = pending.slice(at + 1);
      const command = JSON.parse(line);
      process.stdout.write(json({ type: 'delay', ready: true, input: 'CABLE Output', output: 'Speakers', problem: '', echo: command }));
    }
  });
  if (process.env.FAKE_CRASH_AFTER_MS) setTimeout(() => process.exit(1), Number(process.env.FAKE_CRASH_AFTER_MS));
} else {
  process.stdout.write(json({ type: 'format', rate: 48000, device: 'Fake' }));
  process.stdout.write(samples([0.5, 0.5]));
  if (mode === 'crash') setTimeout(() => process.exit(1), 20);
}
process.stdin.on('end', () => process.exit(0));
process.stdin.resume();
