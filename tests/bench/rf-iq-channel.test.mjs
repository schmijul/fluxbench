import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { solve } from '../../dist/data.js';
import { parseProject } from '../../dist/project/codec.js';
import { noisePowerDbm, runIqChannel } from '../../dist/rf-link/iq-channel.mjs';

const cli = fileURLToPath(new URL('../../cli/rf-iq-json.mjs', import.meta.url));
const link = JSON.parse(readFileSync(new URL('../../dist/examples/free-space-link.fluxbench.json', import.meta.url), 'utf8'));
const state = project => parseProject(JSON.stringify(project));
const base = { txId: 'tx', rxId: 'rx', sampleRate: 32e6 };
const tone = (count, cycles = 3) => {
  const out = new Float64Array(2 * count);
  for (let n = 0; n < count; n += 1) {
    out[2 * n] = Math.cos(2 * Math.PI * cycles * n / count);
    out[2 * n + 1] = Math.sin(2 * Math.PI * cycles * n / count);
  }
  return out;
};
const meanPowerDb = samples => {
  let sum = 0;
  for (const value of samples) sum += value * value;
  return 10 * Math.log10(sum / (samples.length / 2));
};
const edit = change => { const copy = structuredClone(link); change(copy); return copy; };
const air = project => project.parts.find(part => part.id === 'air').props;

function bridge(header, samples) {
  const json = Buffer.from(JSON.stringify(header));
  const length = Buffer.alloc(4);
  length.writeUInt32LE(json.length);
  const result = spawnSync(process.execPath, [cli], {
    input: Buffer.concat([length, json, Buffer.from(samples.buffer)]), timeout: 10000,
  });
  if (result.status) return { error: JSON.parse(result.stderr.toString()).error };
  const size = result.stdout.readUInt32LE(0);
  return { header: JSON.parse(result.stdout.subarray(4, 4 + size).toString()), body: result.stdout.subarray(4 + size) };
}

test('without noise the output is the input times one gain from the power budget', () => {
  const input = tone(1000);
  const { info, samples, sc16 } = runIqChannel(state(link), input, { ...base, noise: false });
  const received = solve(state(link)).received.rx;
  assert.equal(info.rxPowerDbm, received);
  assert.equal(info.gainDb, received - link.parts[0].props.txPower);
  const gain = 10 ** (info.gainDb / 20);
  for (let k = 0; k < input.length; k += 1) assert.equal(samples[k], gain * input[k]);
  assert.ok(Math.abs(meanPowerDb(samples) + info.unitPowerDbm - received) < 1e-9);
  assert.equal(sc16, null);
  assert.deepEqual(info.warnings, []);
});

test('geometry changes the output power like the power budget', () => {
  const run = project => meanPowerDb(runIqChannel(state(project), tone(512), { ...base, noise: false, unitPowerDbm: 0 }).samples);
  const near = run(link);
  assert.ok(Math.abs(near - run(edit(p => { air(p).rxXM = 20; })) - 20 * Math.log10(2)) < 0.002);
  assert.ok(Math.abs(near - run(edit(p => { air(p).rxAzimuthDeg = 0; })) - 25) < 1e-9);
});

test('receiver noise has the thermal power, is seeded and circular', () => {
  const zeros = new Float64Array(2 * 200_000);
  const options = { ...base, unitPowerDbm: 0 };
  const first = runIqChannel(state(link), zeros, options);
  assert.equal(first.info.noiseFigureDb, 8);
  assert.equal(first.info.noisePowerDbm, noisePowerDbm(32e6, 8));
  assert.ok(Math.abs(first.info.noisePowerDbm - (-173.975 + 10 * Math.log10(32e6) + 8)) < 0.001);
  assert.ok(Math.abs(meanPowerDb(first.samples) - first.info.noisePowerDbm) < 0.1);
  let i = 0, q = 0;
  for (let n = 0; n < first.samples.length; n += 2) { i += first.samples[n] ** 2; q += first.samples[n + 1] ** 2; }
  assert.ok(Math.abs(10 * Math.log10(i / q)) < 0.05);
  assert.deepEqual(runIqChannel(state(link), zeros, options).samples, first.samples);
  assert.notDeepEqual(runIqChannel(state(link), zeros, { ...options, seed: 2 }).samples, first.samples);
  const quiet = edit(p => { p.parts[2].props.noiseFigureDb = 3; });
  assert.ok(runIqChannel(state(quiet), zeros, options).info.noisePowerDbm < first.info.noisePowerDbm - 4.9);
  assert.equal(runIqChannel(state(link), tone(64), base).info.snrDb, solve(state(link)).received.rx - noisePowerDbm(32e6, 8));
});

test('delay, carrier phase and frequency offset', () => {
  const input = tone(1000);
  const far = edit(p => { air(p).rxXM = 100; });
  const { info, samples } = runIqChannel(state(far), input, { ...base, noise: false, delay: true });
  assert.equal(info.pathLengthM, 100);
  assert.equal(info.delaySamples, Math.round(100 / 299_792_458 * 32e6));
  assert.equal(info.delaySamples, 11);
  const gain = 10 ** (info.gainDb / 20);
  for (let n = 0; n < 11; n += 1) assert.deepEqual([samples[2 * n], samples[2 * n + 1]], [0, 0]);
  assert.equal(samples[22], gain * input[0]);
  const rotated = runIqChannel(state(link), input, { ...base, noise: false, phaseDeg: 90, cfoHz: 1e5 }).samples;
  const plain = runIqChannel(state(link), input, { ...base, noise: false }).samples;
  for (const n of [0, 1, 500]) {
    const angle = Math.PI / 2 + 2 * Math.PI * 1e5 * n / 32e6;
    const re = plain[2 * n] * Math.cos(angle) - plain[2 * n + 1] * Math.sin(angle);
    assert.ok(Math.abs(rotated[2 * n] - re) < 1e-15);
  }
});

test('SC16 output rounds half away from zero, saturates and counts clipped pairs', () => {
  // Unit power stands for the full scale, the link has 0 dB gain without noise.
  const flat = edit(p => { p.parts.splice(1, 1); p.wires = [{ id: 'w', from: ['tx', 'TX'], to: ['rx', 'RX'] }]; p.parts[1].props.rxFullScaleDbm = -15; });
  const input = new Float64Array([0.5 / 32768, -0.5 / 32768, 1.5 / 32768, -2.5 / 32768, 1, -1, 1.2, 0.1]);
  const { info, sc16 } = runIqChannel(state(flat), input, { ...base, noise: false, sc16: true, unitPowerDbm: -15 });
  assert.equal(info.gainDb, 0);
  assert.deepEqual([...sc16], [1, -1, 2, -3, 32767, -32768, 32767, 3277]);
  assert.equal(info.clippedSamples, 2);
});

test('only the chosen transmitter is in the samples', () => {
  const two = edit(p => {
    p.parts.push({ id: 'jam', type: 'usrp', x: 0, y: 0, props: { txPower: 10 } });
    p.parts.push({ id: 'rx2', type: 'usrp', x: 0, y: 0, props: {} });
    p.wires.push({ id: 'j', from: ['jam', 'TX'], to: ['rx2', 'RX'] });
    p.wires.push({ id: 'k', from: ['tx', 'TX'], to: ['rx2', 'RX'] });
  });
  const result = runIqChannel(state(two), tone(8), { ...base, noise: false });
  assert.equal(result.info.rxPowerDbm, solve(state(link)).received.rx);
  const other = runIqChannel(state(two), tone(8), { ...base, txId: 'jam', rxId: 'rx2', noise: false });
  assert.equal(other.info.gainDb, 0);
});

test('invalid requests fail with a reason', () => {
  const s = state(link);
  assert.throws(() => runIqChannel(s, tone(4), { ...base, txId: 'air' }), /not a USRP part.*tx, rx/);
  assert.throws(() => runIqChannel(s, new Float64Array(8), base), /all zero/);
  assert.throws(() => runIqChannel(s, new Float64Array([NaN, 0]), base), /not finite/);
  assert.throws(() => runIqChannel(s, tone(4), { ...base, cfoHz: 2e7 }), /cfoHz/);
  assert.throws(() => runIqChannel(s, tone(4), { ...base, seed: -1 }), /seed/);
  assert.throws(() => runIqChannel(s, tone(4), { ...base, gain: 1 }), /Unknown option/);
  assert.throws(() => runIqChannel(state(edit(p => { air(p).rxXM = 0; })), tone(4), base), /No RF signal.*separation/);
  assert.throws(() => runIqChannel(state(edit(p => { p.parts[2].props.noiseFigureDb = -1; })), tone(4), base), /noiseFigureDb/);
});

test('the bridge returns the module output byte for byte, also as a batch', () => {
  const input = tone(300);
  const options = { ...base, seed: 7, delay: true, sc16: true };
  const direct = runIqChannel(state(link), input, options);
  const single = bridge({ schemaVersion: 1, project: link, options, sampleCount: 300 }, input);
  assert.deepEqual(single.header.results, [direct.info]);
  assert.deepEqual(single.body, Buffer.concat([Buffer.from(direct.samples.buffer), Buffer.from(direct.sc16.buffer)]));
  const far = edit(p => { air(p).rxXM = 20; });
  const batch = bridge({ schemaVersion: 1, projects: [link, far], options, sampleCount: 300 }, input);
  assert.equal(batch.header.results.length, 2);
  assert.deepEqual(batch.body.subarray(0, single.body.length), single.body);
  assert.ok(batch.header.results[1].rxPowerDbm < direct.info.rxPowerDbm - 6);
  const failing = bridge({ schemaVersion: 1, projects: [link, edit(p => { air(p).rxXM = 0; })], options, sampleCount: 300 }, input);
  assert.match(failing.error, /^projects\[1\]: No RF signal/);
  assert.match(bridge({ schemaVersion: 1, project: link, options, sampleCount: 301 }, input).error, /does not match/);
  assert.match(bridge({ schemaVersion: 1, project: link, options, sampleCount: 300, extra: 1 }, input).error, /Expected schemaVersion/);
});
