// Fixed native UHD example; the shared RF replay engine supplies the channel.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { exampleSc16, simulateSc16 } from '../../dist/rf-link/uhd-replay.mjs';

const [directory, operation] = process.argv.slice(2);
if (!directory || !['fixture', 'filter'].includes(operation)) throw Error('Invalid fixed route operation.');
if (operation === 'fixture') {
  writeFileSync(join(directory, 'input.sc16'), exampleSc16(), { flag: 'wx', mode: 0o600 });
} else {
  const input = readFileSync(join(directory, 'tx-wire.sc16'));
  if (input.length !== 8192) throw Error('Expected exactly 2,048 SC16 pairs from stock TX.');
  const filtered = simulateSc16(input, 80000).output;
  const bytes = Buffer.alloc(filtered.length * 4);
  filtered.forEach((pair, n) => pair.forEach((value, component) => {
    const encoded = Math.round(value * 32768);
    if (!Number.isInteger(encoded) || encoded < -32768 || encoded > 32767)
      throw Error('Fixed filter exceeded its SC16 range.');
    bytes.writeInt16LE(encoded, n * 4 + component * 2);
  }));
  writeFileSync(join(directory, 'rx-wire.sc16'), bytes, { mode: 0o600 });
}
