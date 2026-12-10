import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { solve } from '../../dist/data.js';
import { createWorkbenchIqSession, encodeWorkbenchProbeSc16, workbenchIqDbfs, workbenchIqSpectrum } from '../../dist/bench/workbench-iq.mjs';
import { exampleSc16, SAMPLE_RATE } from '../../dist/rf-link/uhd-replay.mjs';

const fixture = () => JSON.parse(readFileSync(new URL('../../dist/examples/rf-probe.fluxbench.json', import.meta.url), 'utf8'));
const probe = (wire, fraction = 0) => ({kind: 'wire', wire, fraction});
const session = (state, bytes = exampleSc16(), rate = SAMPLE_RATE) =>
  createWorkbenchIqSession(state, solve(state), {txId: 'tx', bytes, sampleRate: rate});
const close = (x, y, tolerance = 1e-10) => assert.ok(Math.abs(x-y) <= tolerance, `${x} differs from ${y}`);

test('a wire fraction uses physical metres and preserves full upstream losses across filter and gain', () => {
  const state = fixture();
  const clock = session(state);
  clock.start();
  clock.advance(256);
  const [before, after, rx] = state.wires;
  const start = clock.read(probe(before));
  const mid = clock.read(probe(before, .5));
  const end = clock.read(probe(before, 1));
  assert.equal(mid.distanceM, 3.5);
  assert.equal(mid.lossDb, 3.5);
  assert.equal(end.distanceM, 7);
  assert.equal(end.wireId, 'before-filter');
  close(workbenchIqDbfs(start.samples)-workbenchIqDbfs(mid.samples), 3.5);
  close(workbenchIqDbfs(start.samples)-workbenchIqDbfs(end.samples), 7);
  // Default 20 MHz passband covers the full ±500 kHz span, applying 1 dB loss.
  close(workbenchIqDbfs(end.samples)-workbenchIqDbfs(clock.read(probe(after)).samples), 1);
  // Upstream cable contributes its full 3 dB before the modeled 12 dB gain.
  close(workbenchIqDbfs(clock.read(probe(rx)).samples)-workbenchIqDbfs(clock.read(probe(after)).samples), 9);
  close(workbenchIqDbfs(clock.read(probe(rx)).samples)-workbenchIqDbfs(clock.read(probe(rx, 1)).samples), 4);
  assert.equal(clock.read(probe({...before})), null, 'stale wire must not silently resolve to an active point');
});

test('filter state survives uneven steps, beginning/ending indices and pause are shared by all wires', () => {
  const state = fixture();
  state.parts[1].props.passbandMHz = .16;
  const a = session(state), b = session(state);
  assert.equal(a.read(probe(state.wires[0])), null);
  assert.equal(a.advance(3).cursor, 0);
  assert.equal(a.start().state, 'running');
  a.advance(97);
  const frame = a.read(probe(state.wires[1], .75));
  assert.equal(frame.endExclusive, 97);
  a.pause();
  assert.equal(a.advance(1000).cursor, 97);
  assert.deepEqual(a.read(probe(state.wires[1], .75)), frame);
  a.start();
  a.advance(420);
  a.advance(1543);
  assert.equal(a.snapshot().state, 'ended');
  assert.equal(a.snapshot().simulationSeconds, .002048);
  b.start();
  b.advance(100000);
  for (const wire of state.wires) {
    const shot = a.read(probe(wire, .32), 1024);
    assert.deepEqual(shot, b.read(probe(wire, .32), 1024));
    assert.equal(shot.endExclusive, 2048);
    assert.equal(shot.firstSample, 1024);
    assert.equal(shot.sampleRate, 1e6);
    assert.equal(shot.carrierHz, 915e6);
  }
  assert.equal(a.advance(1).firstSample, 2048);
});

test('same finite probe window provides calibrated relative FFT bins; narrower filter removes the 220 kHz tone', () => {
  const state = fixture();
  state.parts[1].props.passbandMHz = .16;
  const clock = session(state);
  clock.start();
  clock.advance(2048);
  const get = w => clock.read(probe(w), 1024);
  const [a, b] = state.wires.map(get);
  assert.equal(a.firstSample, b.firstSample);
  assert.equal(a.endExclusive, b.endExclusive);
  const spec = frame => workbenchIqSpectrum(frame.samples, frame.sampleRate, {fftSize:1024, window:'hann'});
  const [before, after] = [spec(a), spec(b)];
  const near = (s, f) => s.powerDbfs[s.frequencyHz.findIndex(x => Math.abs(x-f) < 500)];
  assert.equal(before.usedSamples, 1024);
  assert.ok(Math.abs(near(before, 220000)-near(before, 20000)) < 1.5); // Frequencies are not bin-centered in the bundled recording.
  assert.ok(near(before, 220000)-near(after, 220000) > 37);
  close(near(before, 20000)-near(after, 20000), 8, .2);

  for (const window of ['rectangular','hann','hamming']) {
    const tone = Array.from({length:64}, (_, n)=> [2*Math.cos(-2*Math.PI*7*n/64),2*Math.sin(-2*Math.PI*7*n/64)]);
    const fft=workbenchIqSpectrum(tone, 64000, {fftSize:64, window});
    const index=fft.frequencyHz.indexOf(-7000);
    assert.equal(index, fft.powerDbfs.indexOf(Math.max(...fft.powerDbfs)));
    close(fft.powerDbfs[index], 20*Math.log10(2));
  }
  const short = workbenchIqSpectrum([[.25, 0]], 64000, {fftSize:16});
  assert.equal(short.usedSamples, 1);
  close(short.powerDbfs[0], 20*Math.log10(.25));
  assert.throws(()=>workbenchIqSpectrum(a.samples, a.sampleRate, {fftSize:63}), /power of two/);
});

test('disabling an amplifier removes the downstream sampled wire; competing sources and fan-out are rejected', () => {
  const state = fixture();
  state.parts[2].props.enabled = 0;
  let clock = session(state);
  clock.start();
  clock.advance(256);
  assert.ok(clock.read(probe(state.wires[1])));
  assert.equal(clock.read(probe(state.wires[2])), null);
  clock.stop();
  assert.equal(clock.start().state, 'stopped');
  assert.equal(clock.advance(64).cursor, 256);

  state.wires.push({id:'extra', from:['tx','TX'], to:['rx','RX']});
  assert.throws(() => session(state), /unbranched/);
  state.wires.pop();
  state.parts.push({id:'other',type:'usrp',props:{}});
  state.wires.push({id:'extra', from:['other','TX'], to:['bpf','IN']});
  assert.throws(() => session(state), /multiple sources/);
});

test('SC16 export is little-endian, quantizes without renormalizing, and refuses over-range values', () => {
  const byteValues = encodeWorkbenchProbeSc16([[-1,32767/32768],[257/32768,-258/32768],[.5/32768,0]]);
  assert.deepEqual([...byteValues],[0,128,255,127,1,1,254,254,1,0,0,0]);
  for (const samples of [[],[[1,0]],[[-1.001,0]],[[.1,NaN]],[[0]]])
    assert.throws(()=>encodeWorkbenchProbeSc16(samples),RangeError);

  const state=fixture(), clock=session(state);
  clock.start();
  clock.advance(512);
  const a=clock.read(probe(state.wires[0],0));
  const b=clock.read(probe(state.wires[0],1));
  assert.equal(a.firstSample,256);
  assert.deepEqual(encodeWorkbenchProbeSc16(a.samples),exampleSc16().slice(4*256,4*512));
  assert.notDeepEqual(encodeWorkbenchProbeSc16(a.samples),encodeWorkbenchProbeSc16(b.samples));
});
