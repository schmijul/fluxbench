import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {solve} from '../../dist/data.js';
import {createWorkbenchIqSession} from '../../dist/bench/workbench-iq.mjs';
import {fftRadix2} from '../../dist/fpga/iq.js';
import {pairsToSc16} from '../../dist/rf-link/iq-source.mjs';
import {decodeOfdmPacket,encodeOfdmPacket} from '../../dist/rf-link/ofdm-packet.mjs';

test('OFDM packets are deterministic, use a cyclic prefix and guard bins, and bound UTF-8 length', () => {
  const message = '🌊'.repeat(24);
  const packet = encodeOfdmPacket(message);
  assert.deepEqual(packet, encodeOfdmPacket(message));
  assert.equal(packet.length, 720);
  assert.deepEqual(packet.slice(0, 16), packet.slice(64, 80));
  assert.throws(() => encodeOfdmPacket(''));
  assert.throws(() => encodeOfdmPacket(message + '!'));

  const real = Float64Array.from(packet.slice(16, 80), pair => pair[0]);
  const imag = Float64Array.from(packet.slice(16, 80), pair => pair[1]);
  fftRadix2(real, imag);
  for (let bin = 0; bin < 64; bin++) {
    const magnitude = Math.hypot(real[bin], imag[bin]);
    const used = bin !== 0 && (bin <= 24 || bin >= 40);
    assert.ok(Math.abs(magnitude - (used ? Math.hypot(.75, .75) : 0)) < .001);
  }
  assert.equal(decodeOfdmPacket(packet), message);
});

test('the modeled receiver decodes the complete SC16 packet after cable, filter and amplifier', () => {
  const message = 'Hello from FluxBench!';
  const pairs = encodeOfdmPacket(message);
  const {bytes,clippedPairs} = pairsToSc16(pairs);
  assert.equal(clippedPairs, 0);
  const state = JSON.parse(readFileSync(new URL('../../dist/examples/rf-probe.fluxbench.json', import.meta.url), 'utf8'));
  const session = createWorkbenchIqSession(state, solve(state), {txId: 'tx', bytes, sampleRate: 1e6});
  const rx = {kind: 'wire', wire: state.wires.at(-1), fraction: 1};
  session.start();
  session.advance(pairs.length - 80);
  assert.equal(decodeOfdmPacket(session.read(rx).samples), null);
  session.advance(80);
  const received = session.read(rx).samples;
  assert.notDeepEqual(received, pairs);
  assert.equal(decodeOfdmPacket(received), message);
  received.splice(80, 80, ...encodeOfdmPacket('x'.repeat(20)).slice(80, 160));
  assert.equal(decodeOfdmPacket(received), null);
});
