#!/usr/bin/env node
// One frame or a series of transport blocks. No file paths or device handles.
import { readFileSync } from 'node:fs';
import { endianness } from 'node:os';
import { runFrame, defaults } from '../dist/studio/radio-core.mjs';

function cf32(samples) {
  const b = Buffer.from(samples.buffer, samples.byteOffset, samples.byteLength);
  return (endianness() === 'BE' ? Buffer.from(b).swap32() : b).toString('base64');
}
function decode(encoded) {
  if (typeof encoded !== 'string') throw Error('Use base64 interleaved CF32.');
  const bytes = Buffer.from(encoded, 'base64');
  if (bytes.length % 8 || !bytes.length || bytes.length > 262144 * 8 || bytes.toString('base64') !== encoded)
    throw Error('Use 1–262144 CF32 pairs.');
  if (endianness() === 'BE') bytes.swap32();
  return new Float32Array(bytes.buffer, bytes.byteOffset, bytes.length / 4);
}

function execute(request) {
  const { schemaVersion, action, config, capture, sampleRate, traces } = request;
  if (
    schemaVersion !== 1 ||
    action !== 'radio' ||
    !config ||
    typeof config !== 'object' ||
    Array.isArray(config)
  )
    throw Error('Expected Wireless PHY settings.');
  const settings = { ...defaults };
  for (const key of Object.keys(defaults))
    if (Object.hasOwn(config, key)) {
      if (typeof config[key] !== typeof defaults[key]) throw Error('Invalid setting ' + key);
      settings[key] = config[key];
    }
  if (settings.mode === 'sa') throw Error('Use run_5g_session for standalone sessions.');
  const input = capture === undefined ? null : { samples: decode(capture), sampleRate };
  const { rx, tx, measurement, ...rest } = runFrame(settings, input);
  if (measurement) {
    if (measurement.payload) measurement.payload = Buffer.from(measurement.payload).toString('base64');
    if (!traces) delete measurement.constellation;
  }
  return {
    ...rest,
    config: settings,
    measurement: measurement ?? null,
    source: input ? 'capture' : 'simulation',
    ...(traces ? { rx: cf32(rx), tx: tx ? cf32(tx) : null } : {}),
  };
}

try {
  const input = readFileSync(0, 'utf8');
  if (input.length > 4000000) throw Error('Radio request exceeds 4 MB.');
  const result = execute(JSON.parse(input));
  process.stdout.write(JSON.stringify({ schemaVersion: 1, result }));
} catch (e) {
  process.stderr.write(JSON.stringify({ error: e.message }));
  process.exitCode = 2;
}
