import test from 'node:test';
import assert from 'node:assert/strict';
import { MessageParser } from '../parser.js';

function frame(type, payload) {
  const header = Buffer.alloc(5);
  header[0] = type;
  header.writeUInt32LE(payload.length, 1);
  return Buffer.concat([header, payload]);
}
const jsonFrame = (value) => frame(1, Buffer.from(JSON.stringify(value)));
const samplesFrame = (values) => frame(2, Buffer.from(new Float32Array(values).buffer));

test('parses several messages joined in one chunk', () => {
  const parser = new MessageParser();
  const messages = parser.push(Buffer.concat([jsonFrame({ type: 'format', rate: 48000 }), samplesFrame([0.5, -0.25]), samplesFrame([1])]));
  assert.equal(messages.length, 3);
  assert.deepEqual(messages[0].json, { type: 'format', rate: 48000 });
  assert.deepEqual([...messages[1].samples], [0.5, -0.25]);
  assert.deepEqual([...messages[2].samples], [1]);
});

test('parses a message split at every possible byte boundary', () => {
  const bytes = Buffer.concat([jsonFrame({ type: 'status', state: 'x' }), samplesFrame([0.125, 0.5, -1])]);
  for (let cut = 1; cut < bytes.length; cut += 1) {
    const parser = new MessageParser();
    const messages = [...parser.push(bytes.subarray(0, cut)), ...parser.push(bytes.subarray(cut))];
    assert.equal(messages.length, 2, `cut at ${cut}`);
    assert.deepEqual([...messages[1].samples], [0.125, 0.5, -1]);
  }
});

test('parses a stream delivered one byte at a time', () => {
  const parser = new MessageParser();
  const messages = [];
  for (const byte of Buffer.concat([samplesFrame([0.75]), jsonFrame({ type: 'error', message: 'm' })])) {
    messages.push(...parser.push(Buffer.from([byte])));
  }
  assert.equal(messages.length, 2);
  assert.equal(messages[1].json.message, 'm');
});

test('holds a partial message until the rest arrives', () => {
  const parser = new MessageParser();
  const bytes = samplesFrame([1, 2, 3, 4]);
  assert.deepEqual(parser.push(bytes.subarray(0, 4)), []);
  assert.deepEqual(parser.push(bytes.subarray(4, 12)), []);
  const [message] = parser.push(bytes.subarray(12));
  assert.deepEqual([...message.samples], [1, 2, 3, 4]);
});

test('samples are an aligned copy that does not alias the input chunk', () => {
  const parser = new MessageParser();
  const bytes = Buffer.concat([Buffer.from([0]), samplesFrame([0.5])]).subarray(1);
  const [message] = parser.push(bytes);
  assert.equal(message.samples.byteOffset, 0);
  bytes.fill(0);
  assert.equal(message.samples[0], 0.5);
});

test('an empty sample message is allowed', () => {
  assert.equal(new MessageParser().push(samplesFrame([]))[0].samples.length, 0);
});

test('rejects unknown types, odd sample lengths and absurd sizes', () => {
  assert.throws(() => new MessageParser().push(frame(9, Buffer.alloc(0))), /Corrupt/);
  assert.throws(() => new MessageParser().push(frame(2, Buffer.alloc(3))), /Corrupt/);
  const huge = Buffer.alloc(5);
  huge[0] = 2;
  huge.writeUInt32LE(0xffffffff, 1);
  assert.throws(() => new MessageParser().push(huge), /Corrupt/);
});

test('recovers after a corrupt stream is thrown away', () => {
  const parser = new MessageParser();
  assert.throws(() => parser.push(frame(9, Buffer.alloc(0))));
  assert.equal(parser.push(samplesFrame([1])).length, 1);
});
