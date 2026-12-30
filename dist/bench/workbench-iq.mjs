import { catalog, rfCableModel } from '../data.js';
import { fftRadix2, parseIqSc16 } from '../fpga/iq.js';
import { iqUnitPowerDbm, receiverNoise } from '../rf-link/iq-channel.mjs';
import { decodeOfdmPacket } from '../rf-link/ofdm-packet.mjs';

const MAX_WIRES = 16;
const MAX_SAMPLES = 8192;
const TAPS = 65;
const MID = (TAPS - 1) / 2;
const key = (partId, pin) => JSON.stringify([partId, pin]);
const isPort = (endpoint, pin) => endpoint?.[0] === pin[0] && endpoint[1] === pin[1];
const props = part => ({ ...catalog[part.type].props, ...part.props });
const amplitude = db => 10 ** (db / 20);

function checkedDb(value, label, min = 0, max = 120) {
  const number = Number(value);
  if (!Number.isFinite(number) || number < min || number > max)
    throw new RangeError(`${label} must be between ${min} and ${max} dB in sampled mode.`);
  return number;
}

const gainStage = gain => ([i, q]) => [i * gain, q * gain];

// DC-normalized Hamming-windowed sinc, modulated to a complex baseband
// center. Over the modeled span a fully in/out-of-band filter is a scalar
// loss, not an undersampled FIR. The partial-band approximation adds a
// delayed stopband term to encode the configured rejection level.
function filterStage(part, carrierHz, sampleRate) {
  const p = props(part);
  const c = Number(p.centerMHz) * 1e6 - carrierHz;
  const half = Number(p.passbandMHz) * 5e5;
  if (!Number.isFinite(c) || !Number.isFinite(half) || half <= 0 ||
      !Number.isFinite(c-half) || !Number.isFinite(c+half))
    throw new RangeError('The sampled filter requires a finite center frequency and positive bandwidth.');
  const pass = amplitude(-checkedDb(p.insertionLoss, 'Insertion loss'));
  const stop = amplitude(-checkedDb(p.rejectionDB, 'Rejection'));
  const nyquist = sampleRate / 2;
  const low = Math.max(-nyquist, c - half), high = Math.min(nyquist, c + half);
  if (low >= high) return gainStage(stop);
  if (low === -nyquist && high === nyquist) return gainStage(pass);
  const ratio = (high - low) / (2 * sampleRate);
  const center = (high + low) / (2 * sampleRate);
  const envelope = Array.from({length: TAPS}, (_, k) => {
    const m = k - MID;
    const sinc = m ? Math.sin(2 * Math.PI * ratio * m) / (Math.PI * m) : 2 * ratio;
    return sinc * (0.54 - 0.46 * Math.cos(2 * Math.PI * k / (TAPS - 1)));
  });
  const sum = envelope.reduce((a, b) => a + b, 0);
  const taps = envelope.map((v, k) => {
    const phase = 2 * Math.PI * center * (k - MID);
    const scale = v / sum * (pass - stop);
    return [scale * Math.cos(phase) + (k === MID ? stop : 0), scale * Math.sin(phase)];
  });
  let count = 0;
  const historyI = new Float64Array(TAPS), historyQ = new Float64Array(TAPS);
  return ([inputI, inputQ]) => {
    const at = count % TAPS;
    historyI[at] = inputI;
    historyQ[at] = inputQ;
    let i = 0, q = 0;
    for (let k = 0; k < TAPS && k <= count; k++) {
      const n = (at + TAPS - k) % TAPS;
      const [a, b] = taps[k];
      i += a * historyI[n] - b * historyQ[n];
      q += b * historyI[n] + a * historyQ[n];
    }
    count++;
    return [i, q];
  };
}

/**
 * Compile the selected source's unbranched Workbench RF route. Probe labels
 * are not inferred from nearby parts. Real graph connectivity and scalar
 * enable/ground checks establish which wires are powered and supported.
 * Stops at the end of the chain; unsupported branches/multi-drives throw.
 */
function compileRoute(state, scalar, txId, carrierHz, sampleRate, total) {
  const byId = new Map(state.parts.map(part => [part.id, part]));
  const seen = new Set([txId]);
  let outlet = [txId, 'TX'];
  const stages = [];
  for (;;) {
    const outgoing = state.wires.filter(wire => isPort(wire.from, outlet));
    if (outgoing.length > 1) throw new Error('Sampled I/Q requires an unbranched TX path.');
    if (outgoing.length === 0) break;
    if (stages.length === MAX_WIRES) throw new RangeError(`Sampled I/Q supports at most ${MAX_WIRES} cables.`);
    const [wire] = outgoing;
    if (state.wires.filter(w => isPort(w.to, wire.to)).length !== 1)
      throw new Error('Sampled I/Q cannot mix multiple sources at one input.');
    const accepted = scalar.rfWireSignals.get(wire);
    if (!accepted) throw new Error('The Workbench did not accept the selected RF cable.');
    const lossDb = checkedDb(accepted.lossDb, 'Total cable loss', 0, 240);
    const lengthM = rfCableModel(wire)?.lengthM ?? 0;
    const stage = {wire, lossDb, lengthM, gain: amplitude(-lossDb), values: new Float64Array(total * 2)};
    stages.push(stage);
    const [targetId, port] = wire.to;
    const target = byId.get(targetId);
    if (target?.type === 'usrp' && port === 'RX') break;
    if (!target || seen.has(targetId) || port !== 'IN')
      throw new Error('Sampled I/Q requires a directed, acyclic RF path.');
    if (target.type === 'amp') {
      // Static snapshot of the same enable/ground rules as scalar simulation.
      // An inactive amplifier receives samples at IN but cannot drive OUT.
      if (!Number.isFinite(scalar.rfPinLevels.get(key(targetId, 'OUT')))) break;
      const p = props(target);
      stage.next = gainStage(amplitude(checkedDb(Number(p.gain) - Number(p.attenuation), 'Net amplifier gain', -120, 120)));
    } else if (target.type === 'rfFilter') {
      stage.next = filterStage(target, carrierHz, sampleRate);
    } else {
      throw new Error('Sampled I/Q supports wired filters and amplifiers, not this RF component.');
    }
    seen.add(targetId);
    outlet = [targetId, 'OUT'];
  }
  if (!stages.length) throw new Error('Connect a cable to the selected virtual TX first.');
  return stages;
}

/** One causal graph for both finite replay and incremental samples. */
export function createWorkbenchIqStream(state, scalarResult, {txId, sampleRate, capacity = MAX_SAMPLES}) {
  if (!Number.isInteger(sampleRate) || sampleRate < 2001 || sampleRate > 100000000)
    throw new RangeError('Sample rate must be an integer from 2,001 to 100,000,000 samples/s.');
  if (!(scalarResult?.rfWireSignals instanceof Map) || !(scalarResult?.rfPinLevels instanceof Map))
    throw new TypeError('Current Workbench wiring result required.');
  const tx = state.parts.find(part => part.id === txId);
  if (tx?.type !== 'usrp') throw new TypeError('Select a virtual USRP TX for the SC16 source.');
  const carrierHz = Number(props(tx).frequencyHz);
  if (!Number.isFinite(carrierHz) || carrierHz <= 0) throw new RangeError('Enter a positive TX carrier frequency.');
  if (!Number.isInteger(capacity) || capacity < 1 || capacity > MAX_SAMPLES)
    throw new RangeError('Invalid sample history capacity.');
  const stages = compileRoute(state, scalarResult, txId, carrierHz, sampleRate, capacity);
  let cursor = 0;
  let closed = false;
  return {
    close() { closed = true; },
    push(input) {
      if (closed) throw new Error('Sample stream is closed.');
      for (const [i, q] of input) {
        let signal = [i / 32768, q / 32768];
        for (const stage of stages) {
          const index = (cursor % capacity) * 2;
          stage.values[index] = signal[0];
          stage.values[index + 1] = signal[1];
          if (stage.next) signal = stage.next([signal[0] * stage.gain, signal[1] * stage.gain]);
        }
        cursor++;
      }
    },
    read(point, size = 256) {
      if (!Number.isSafeInteger(size) || size < 1 || size > MAX_SAMPLES)
        throw new RangeError(`Probe window must contain 1–${MAX_SAMPLES} samples.`);
      if (point?.kind !== 'wire' || !cursor) return null;
      const stage = stages.find(s => s.wire === point.wire);
      if (!stage) return null;
      const fraction = Math.max(0, Math.min(1, Number.isFinite(point.fraction) ? point.fraction : .5));
      const gain = amplitude(-stage.lossDb * fraction);
      const firstSample = Math.max(0, cursor - Math.min(size, capacity));
      const samples = Array.from({length: cursor - firstSample}, (_, index) => {
        const n = 2 * ((firstSample + index) % capacity);
        return [stage.values[n] * gain, stage.values[n+1] * gain];
      });
      return {samples, firstSample, endExclusive: cursor, sampleRate, carrierHz,
        distanceM: stage.lengthM * fraction, lossDb: stage.lossDb * fraction, wireId: stage.wire.id};
    },
  };
}

/** Finite playback using the same sample graph as streaming. */
export function createWorkbenchIqSession(state, scalarResult, {txId, bytes, sampleRate}) {
  const input = parseIqSc16(bytes);
  const total = input.length;
  if (!total) throw new RangeError('SC16 must contain at least one pair.');
  const stream = createWorkbenchIqStream(state, scalarResult, {txId, sampleRate, capacity: total});
  let cursor = 0;
  let mode = 'ready';
  const snapshot = () => ({state: mode, cursor, total, simulationSeconds: cursor / sampleRate});
  return {
    snapshot,
    start() {
      if (mode === 'ready' || mode === 'paused') mode = 'running';
      return snapshot();
    },
    pause() {
      if (mode === 'running') mode = 'paused';
      return snapshot();
    },
    stop() {
      if (mode !== 'ended') mode = 'stopped';
      return snapshot();
    },
    advance(count) {
      if (!Number.isSafeInteger(count) || count < 0)
        throw new RangeError('Sample count must be a non-negative safe integer.');
      const firstSample = cursor;
      const limit = mode === 'running' ? cursor + Math.min(count, total - cursor) : cursor;
      if (limit > cursor) stream.push(input.slice(cursor, limit));
      cursor = limit;
      if (cursor === total) mode = 'ended';
      return {firstSample, ...snapshot()};
    },
    read: stream.read,
    receivePacket(point, seed = 1) {
      if (mode !== 'ended' || point?.wire?.to[1] !== 'RX') return null;
      const frame = stream.read({...point, fraction: 1}, total);
      if (!frame) return null;
      const tx = state.parts.find(part => part.id === txId);
      const rx = state.parts.find(part => part.id === point.wire.to[0]);
      // SC16 codes are normalized by the stream before the first cable.
      const inputDbfs = workbenchIqDbfs(input) - 20 * Math.log10(32768);
      if (!Number.isFinite(inputDbfs)) return {text: null, reason: 'Silent TX, no power reference'};
      const unit = iqUnitPowerDbm(props(tx).txPower, inputDbfs);
      if (!Number.isFinite(unit)) return {text: null, reason: 'Invalid TX power'};
      let noise;
      try {
        noise = receiverNoise(sampleRate, props(rx).noiseFigureDb, unit, seed);
      } catch (error) {
        return {text: null, reason: error.message};
      }
      const rxPowerDbm = unit + workbenchIqDbfs(frame.samples);
      const text = decodeOfdmPacket(frame.samples.map(([i, q]) => noise.add(i, q)));
      return {text, rxPowerDbm, noisePowerDbm: noise.powerDbm, snrDb: rxPowerDbm - noise.powerDbm};
    },
  };
}

/** Encode measured samples without normalization or clipping. */
export function encodeWorkbenchProbeSc16(samples) {
  if (!Array.isArray(samples) || !samples.length || samples.length > MAX_SAMPLES)
    throw new RangeError(`Export requires 1–${MAX_SAMPLES} measured pairs.`);
  const result = new Uint8Array(samples.length * 4);
  const view = new DataView(result.buffer);
  for (const [index, pair] of samples.entries()) {
    for (let channel = 0; channel < 2; channel++) {
      const sample = pair?.[channel];
      if (!Number.isFinite(sample) || sample < -1 || sample > 32767 / 32768)
        throw new RangeError('This window exceeds SC16 full scale. Reduce gain before exporting.');
      view.setInt16(index * 4 + channel * 2, Math.round(sample * 32768), true);
    }
  }
  return result;
}

export function workbenchIqDbfs(samples) {
  if (!samples.length) return -Infinity;
  const mean = samples.reduce((p, [i, q]) => p + i*i + q*q, 0) / samples.length;
  return mean ? 10 * Math.log10(mean) : -Infinity;
}

/** FFT-shifted complex tone level in dBFS, normalized by window coherent gain.
 * For a partial frame the emitted samples are windowed, then zero-padded.
 * This is a tone spectrum, not a power spectral density in dBFS/Hz.
 */
export function workbenchIqSpectrum(samples, sampleRate, {fftSize = 256, window = 'hann'} = {}) {
  if (!Number.isInteger(fftSize) || fftSize < 16 || fftSize > MAX_SAMPLES || (fftSize & (fftSize - 1)))
    throw new RangeError('FFT size must be a power of two from 16 to 8192.');
  if (!['hann', 'hamming', 'rectangular'].includes(window)) throw new RangeError('Unknown FFT window.');
  if (!Number.isFinite(sampleRate) || sampleRate <= 0) throw new RangeError('Sample rate must be positive.');
  const usedSamples = Math.min(samples.length, fftSize);
  if (!usedSamples) return {frequencyHz: [], powerDbfs: [], fftSize, window, usedSamples};
  const real = new Float64Array(fftSize), imag = new Float64Array(fftSize);
  let normalization = 0;
  for (let n = 0; n < usedSamples; n++) {
    const pair = samples[samples.length - usedSamples + n];
    if (!Number.isFinite(pair?.[0]) || !Number.isFinite(pair[1])) throw new TypeError('Expected finite normalized complex samples.');
    const phase = 2 * Math.PI * n / usedSamples;
    const w = usedSamples === 1 || window === 'rectangular' ? 1 :
      window === 'hann' ? .5 - .5 * Math.cos(phase) : .54 - .46 * Math.cos(phase);
    normalization += w;
    real[n] = w * pair[0];
    imag[n] = w * pair[1];
  }
  fftRadix2(real, imag);
  const midpoint = fftSize / 2;
  const frequencyHz = new Array(fftSize), powerDbfs = new Array(fftSize);
  for (let n = 0; n < fftSize; n++) {
    const index = (n + midpoint) % fftSize;
    frequencyHz[n] = (n - midpoint) * sampleRate / fftSize;
    const level = Math.hypot(real[index], imag[index]) / normalization;
    powerDbfs[n] = level ? 20 * Math.log10(level) : -Infinity;
  }
  return {frequencyHz, powerDbfs, fftSize, window, usedSamples};
}
