// Fixed engines only. User input is data, never an executable or a module name.
import { createHash } from 'node:crypto';

import { sharedProject } from '../cli/shared.mjs';

async function run(engine, input) {
  switch (engine) {
    case 'shared':
      return sharedProject(input);
    case 'network':
      return (await import('../dist/studio/network-core.mjs')).sweepNetwork(input);
    case 'ngspice':
      return (await import('./circuit-ngspice.mjs')).ngspice(input);
    case 'openems':
      return (await import('./openems.mjs')).openems(input);
    case '5g-sa':
      return (await import('./sa-session.mjs')).runSession(input);
    default:
      throw Error('Unsupported engine.');
  }
}

// Let each native adapter clean up its temporary directory after the process
// group receives SIGTERM. The parent enforces a hard stop if cleanup stalls.
process.on('SIGTERM', () => {});
process.once('message', async ({ engine, input }) => {
  let message;
  try {
    const result = await run(engine, input);
    if (result?.ok === false) throw Error(result.error || 'Analysis failed.');
    const body = JSON.stringify(result);
    const bytes = Buffer.byteLength(body);
    if (bytes > 8 * 1024 * 1024) throw Error('Analysis output exceeds 8 MiB. Reduce the sweep or mesh.');
    const sha256 = createHash('sha256').update(body).digest('hex');
    message = { body, bytes, sha256 };
  } catch (error) {
    message = { error: String(error.message || error).slice(0, 1000) };
  }
  process.send(message, () => process.disconnect());
});
