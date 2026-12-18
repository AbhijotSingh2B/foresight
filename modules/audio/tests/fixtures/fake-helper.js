// Stands in for helper.py in tests. FAKE_MODE: steady | crash | split | missing-package | silent-exit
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
} else {
  process.stdout.write(json({ type: 'format', rate: 48000, device: 'Fake' }));
  process.stdout.write(samples([0.5, 0.5]));
  if (mode === 'crash') setTimeout(() => process.exit(1), 20);
}
process.stdin.on('end', () => process.exit(0));
process.stdin.resume();
