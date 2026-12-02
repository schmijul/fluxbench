/** Parse the Intel HEX emitted by arduino-cli into an avr8js program image. */
export function parseIntelHex(text) {
  if (typeof text !== "string" || !text.trim()) throw new Error("The compiled HEX file is empty.");
  const bytes = new Map();
  let upper = 0;
  let eof = false;

  for (const [index, raw] of text.split(/\r?\n/).entries()) {
    const line = raw.trim();
    if (!line) continue;
    if (!/^:[0-9A-Fa-f]+$/.test(line) || line.length < 11 || line.length % 2 === 0) {
      throw new Error(`Invalid Intel HEX record on line ${index + 1}.`);
    }
    const record = Uint8Array.from(line.slice(1).match(/../g).map((pair) => Number.parseInt(pair, 16)));
    const length = record[0];
    if (record.length !== length + 5) throw new Error(`Intel HEX length mismatch on line ${index + 1}.`);
    if ((record.reduce((sum, value) => sum + value, 0) & 0xff) !== 0) {
      throw new Error(`Intel HEX checksum mismatch on line ${index + 1}.`);
    }
    const address = (record[1] << 8) | record[2];
    const type = record[3];
    if (type === 0x00) {
      for (let offset = 0; offset < length; offset += 1) bytes.set(upper + address + offset, record[4 + offset]);
    } else if (type === 0x01) {
      eof = true;
      break;
    } else if (type === 0x04 && length === 2) {
      upper = ((record[4] << 8) | record[5]) << 16;
    } else if (type !== 0x02 && type !== 0x03 && type !== 0x05) {
      throw new Error(`Unsupported Intel HEX record type 0x${type.toString(16)}.`);
    }
  }
  if (!eof) throw new Error("Intel HEX is missing its end-of-file record.");
  const highest = Math.max(-1, ...bytes.keys());
  if (highest < 0 || highest >= 32 * 1024) throw new Error("Compiled image is empty or exceeds the ATmega328P flash size.");
  const image = new Uint8Array(highest + 1 + ((highest + 1) % 2));
  image.fill(0xff);
  for (const [address, value] of bytes) image[address] = value;
  return image;
}
