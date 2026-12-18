const HEADER_BYTES = 10;
const MAX_DATA_BYTES = 1440;
const FLAGS_VERSION_1 = 0x40;
const FLAG_PUSH = 0x01;
const TYPE_RGB = 0x0b;
const TYPE_RGBW = 0x1b;
const DESTINATION_DISPLAY = 1;

export class DdpEncoder {
  #sequence = 0;

  packets(bytes, channels) {
    const perPacket = Math.floor(MAX_DATA_BYTES / channels) * channels;
    const packets = [];
    for (let offset = 0; offset < bytes.length; offset += perPacket) {
      const length = Math.min(perPacket, bytes.length - offset);
      const last = offset + length >= bytes.length;
      this.#sequence = (this.#sequence % 15) + 1;
      const packet = new Uint8Array(HEADER_BYTES + length);
      const view = new DataView(packet.buffer);
      packet[0] = FLAGS_VERSION_1 | (last ? FLAG_PUSH : 0);
      packet[1] = this.#sequence;
      packet[2] = channels === 4 ? TYPE_RGBW : TYPE_RGB;
      packet[3] = DESTINATION_DISPLAY;
      view.setUint32(4, offset);
      view.setUint16(8, length);
      packet.set(bytes.subarray(offset, offset + length), HEADER_BYTES);
      packets.push(packet);
    }
    return packets;
  }
}
