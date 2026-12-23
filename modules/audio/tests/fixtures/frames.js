// The helper's wire format: 1 type byte, 4 length bytes (little endian), payload.
export function frame(type, payload) {
  const header = Buffer.alloc(5);
  header[0] = type;
  header.writeUInt32LE(payload.length, 1);
  return Buffer.concat([header, payload]);
}
export const jsonFrame = (value) => frame(1, Buffer.from(JSON.stringify(value)));
export const samplesFrame = (values) => frame(2, Buffer.from(new Float32Array(values).buffer));
