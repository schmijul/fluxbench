// Complex baseband samples through a Workbench RF project: the scalar power
// budget of `solve()` sets one complex gain from a chosen TX USRP to a chosen
// RX USRP, then seeded receiver noise, optional impairments and optional SC16
// quantisation are applied. Pure: the browser and the Node bridge share it.
import { catalog, solve } from '../data.js';

export const IQ_LIMITS = Object.freeze({ maxSamples: 4_194_304, maxBatchSamples: 8_388_608, maxCases: 512 });
export const USRP_IQ_DEFAULTS = Object.freeze({ noiseFigureDb: 8, rxFullScaleDbm: -20 });
const BOLTZMANN = 1.380649e-23;
const T0 = 290;
const LIGHT_SPEED = 299_792_458;
const OPTIONS = new Set(['txId', 'rxId', 'sampleRate', 'seed', 'noise', 'unitPowerDbm', 'delay', 'phaseDeg', 'cfoHz', 'sc16']);

const finiteIn = (value, lo, hi) => typeof value === 'number' && Number.isFinite(value) && value >= lo && value <= hi;

/** Thermal noise in dBm over `sampleRate` Hz for a 290 K source and noise figure (dB). */
export function noisePowerDbm(sampleRate, noiseFigureDb) {
  return 10 * Math.log10(1000 * BOLTZMANN * sampleRate * (T0 + (10 ** (noiseFigureDb / 10) - 1) * T0));
}

function rotl(x, k) { return (x << k) | (x >>> (32 - k)); }

/** Seeded uniform doubles in [0, 1): xoshiro128** seeded by splitmix32. */
function uniformSource(seed) {
  let a = seed | 0;
  const split = () => {
    a = (a + 0x9e3779b9) | 0;
    let z = Math.imul(a ^ (a >>> 16), 0x85ebca6b);
    z = Math.imul(z ^ (z >>> 13), 0xc2b2ae35);
    return (z ^ (z >>> 16)) | 0;
  };
  let s0 = split(), s1 = split(), s2 = split(), s3 = split();
  const next = () => {
    const result = Math.imul(rotl(Math.imul(s1, 5), 7), 9) >>> 0;
    const t = s1 << 9;
    s2 ^= s0; s3 ^= s1; s1 ^= s2; s0 ^= s3; s2 ^= t; s3 = rotl(s3, 11);
    return result;
  };
  return () => ((next() >>> 5) * 67_108_864 + (next() >>> 6)) / 9_007_199_254_740_992;
}

// The mean power of the transmitted frame represents the configured TX level.
export function iqUnitPowerDbm(txPowerDbm, inputPowerDbm) {
  if (inputPowerDbm === null) throw new Error('The input is all zero; pass unitPowerDbm to set its scale');
  return txPowerDbm - inputPowerDbm;
}

export function receiverNoise(sampleRate, noiseFigureDb, unitPowerDbm, seed = 1) {
  if (!finiteIn(noiseFigureDb, 0, 100)) throw new Error('RX noiseFigureDb must be between 0 and 100 dB');
  const powerDbm = noisePowerDbm(sampleRate, noiseFigureDb);
  const sigma = Math.sqrt(10 ** ((powerDbm - unitPowerDbm) / 10) / 2);
  const uniform = uniformSource(seed);
  return {
    powerDbm,
    add(i, q) {
      const radius = sigma * Math.sqrt(-2 * Math.log(1 - uniform()));
      const angle = 2 * Math.PI * uniform();
      return [i + radius * Math.cos(angle), q + radius * Math.sin(angle)];
    },
  };
}

function usrp(state, id, role) {
  const part = Array.isArray(state?.parts) ? state.parts.find(candidate => candidate?.id === id) : null;
  if (!part || part.type !== 'usrp') {
    const ids = (state?.parts || []).filter(candidate => candidate?.type === 'usrp').map(candidate => candidate.id);
    throw new Error(`${role} “${id}” is not a USRP part in the project (USRPs: ${ids.join(', ') || 'none'})`);
  }
  return { ...catalog.usrp.props, ...part.props };
}

function checkOptions(options) {
  if (options === null || typeof options !== 'object' || Array.isArray(options)) throw new Error('Options must be an object');
  const unknown = Object.keys(options).filter(key => !OPTIONS.has(key));
  if (unknown.length) throw new Error(`Unknown option: ${unknown.join(', ')}`);
  const { txId, rxId, sampleRate, seed = 1, noise = true, unitPowerDbm = null, delay = false,
    phaseDeg = 0, cfoHz = 0, sc16 = false } = options;
  if (typeof txId !== 'string' || !txId || typeof rxId !== 'string' || !rxId) throw new Error('txId and rxId must be part IDs');
  if (!finiteIn(sampleRate, 1, 1e11)) throw new Error('sampleRate must be between 1 Hz and 100 GHz');
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) throw new Error('seed must be an integer from 0 to 4294967295');
  for (const [name, value] of Object.entries({ noise, delay, sc16 })) {
    if (typeof value !== 'boolean') throw new Error(`${name} must be true or false`);
  }
  if (unitPowerDbm !== null && !finiteIn(unitPowerDbm, -300, 300)) throw new Error('unitPowerDbm must be null or between -300 and 300 dBm');
  if (!finiteIn(phaseDeg, -36000, 36000)) throw new Error('phaseDeg must be between -36000 and 36000');
  if (!finiteIn(cfoHz, -sampleRate / 2, sampleRate / 2)) throw new Error('cfoHz must be within ±sampleRate/2');
  return { txId, rxId, sampleRate, seed, noise, unitPowerDbm, delay, phaseDeg, cfoHz, sc16 };
}

/**
 * Free-space length of the unique RF path from tx.TX to rx.RX. Each RF input
 * accepts one source, so walking backwards from the RX over energized wires
 * finds the path.
 */
function pathLength(state, solved, txId, rxId) {
  const energized = [...solved.rfWireSignals.keys()];
  let endpoint = [rxId, 'RX'];
  let lengthM = 0;
  for (let step = 0; step <= energized.length; step += 1) {
    const wire = energized.find(candidate => candidate.to?.[0] === endpoint[0] && candidate.to?.[1] === endpoint[1]);
    if (!wire) break;
    const [sourceId, sourcePin] = wire.from;
    if (sourceId === txId && sourcePin === 'TX') return lengthM;
    lengthM += solved.rfAirPaths[sourceId]?.distanceM ?? 0;
    endpoint = [sourceId, 'IN'];
  }
  throw new Error(`No RF path from “${txId}”.TX to “${rxId}”.RX was found`);
}

/**
 * Send interleaved float64 I/Q `samples` (I0, Q0, I1, Q1, …) from `txId` to
 * `rxId` of a parsed project `state`. Returns `{info, samples, sc16}` where
 * `samples` is a new Float64Array in the input's units and `sc16` an Int16Array
 * of interleaved RX codes (or null).
 */
export function runIqChannel(state, samples, options) {
  const settings = checkOptions(options);
  const { txId, rxId, sampleRate, seed, noise, delay, phaseDeg, cfoHz, sc16 } = settings;
  if (!(samples instanceof Float64Array) || samples.length % 2) throw new Error('samples must be interleaved float64 I/Q');
  const count = samples.length / 2;
  if (count < 1 || count > IQ_LIMITS.maxSamples) throw new Error(`Send 1–${IQ_LIMITS.maxSamples} samples`);
  let energy = 0;
  for (let k = 0; k < samples.length; k += 1) {
    if (!Number.isFinite(samples[k])) throw new Error(`Sample ${k >> 1} is not finite`);
    energy += samples[k] * samples[k];
  }
  const tx = usrp(state, txId, 'TX');
  const rx = usrp(state, rxId, 'RX');
  if (!Number.isFinite(tx.txPower)) throw new Error(`TX “${txId}” needs a finite txPower in dBm`);

  // Only the chosen transmitter drives the copy; other TX ports are unplugged.
  const others = new Set(state.parts.filter(part => part?.type === 'usrp' && part.id !== txId).map(part => part.id));
  const isolated = { ...state, wires: (state.wires || []).filter(wire => !(others.has(wire?.from?.[0]) && wire.from[1] === 'TX')) };
  const solved = solve(isolated);
  const warnings = [...solved.warnings];
  const rxPowerDbm = solved.received[rxId];
  if (rxPowerDbm == null) {
    throw new Error(`No RF signal from “${txId}” reaches “${rxId}”${warnings.length ? `: ${warnings.join(' ')}` : ''}`);
  }
  const full = solve(state).received[rxId];
  if (full !== rxPowerDbm) warnings.push(`Other transmitters also reach “${rxId}” (${full} dBm in the power budget); only “${txId}” is in the samples.`);
  const pathLengthM = pathLength(isolated, solved, txId, rxId);

  const txPowerDbm = tx.txPower;
  const gainDb = rxPowerDbm - txPowerDbm;
  const inputPowerDbm = energy > 0 ? 10 * Math.log10(energy / count) : null;
  const unitPowerDbm = settings.unitPowerDbm ?? iqUnitPowerDbm(txPowerDbm, inputPowerDbm);
  const noiseFigureDb = noise ? rx.noiseFigureDb : null;
  const receiver = noise ? receiverNoise(sampleRate, noiseFigureDb, unitPowerDbm, seed) : null;
  const noisePowerDbm_ = receiver?.powerDbm ?? null;
  const rxFullScaleDbm = sc16 ? rx.rxFullScaleDbm : null;
  if (sc16 && !finiteIn(rxFullScaleDbm, -300, 300)) throw new Error(`RX “${rxId}” rxFullScaleDbm must be between -300 and 300 dBm`);

  const delaySeconds = delay ? pathLengthM / LIGHT_SPEED : 0;
  const delaySamples = Math.min(count, Math.round(delaySeconds * sampleRate));
  const amplitude = 10 ** (gainDb / 20);
  const phase = phaseDeg * Math.PI / 180;
  const step = 2 * Math.PI * cfoHz / sampleRate;
  let gr = amplitude * Math.cos(phase), gi = amplitude * Math.sin(phase);
  if (phaseDeg === 0) gi = 0;
  const complexGain = [gr, gi];
  const output = new Float64Array(samples.length);
  for (let n = 0; n < count; n += 1) {
    let yr = 0, yi = 0;
    if (n >= delaySamples) {
      const xr = samples[2 * (n - delaySamples)], xi = samples[2 * (n - delaySamples) + 1];
      if (cfoHz !== 0) {
        gr = amplitude * Math.cos(phase + step * n);
        gi = amplitude * Math.sin(phase + step * n);
      }
      yr = gr * xr - gi * xi;
      yi = gr * xi + gi * xr;
    }
    if (receiver) [yr, yi] = receiver.add(yr, yi);
    output[2 * n] = yr;
    output[2 * n + 1] = yi;
  }

  let codes = null, clippedSamples = null;
  if (sc16) {
    codes = new Int16Array(samples.length);
    clippedSamples = 0;
    const scale = 32768 * 10 ** ((unitPowerDbm - rxFullScaleDbm) / 20);
    for (let n = 0; n < count; n += 1) {
      let clipped = false;
      for (let c = 0; c < 2; c += 1) {
        const scaled = output[2 * n + c] * scale;
        let code = Math.sign(scaled) * Math.floor(Math.abs(scaled) + 0.5);
        if (code > 32767) { code = 32767; clipped = true; } else if (code < -32768) { code = -32768; clipped = true; }
        codes[2 * n + c] = code;
      }
      clippedSamples += clipped;
    }
  }

  const info = {
    schemaVersion: 1, txId, rxId, sampleRate, sampleCount: count, seed,
    txPowerDbm, rxPowerDbm, gainDb, complexGain, unitPowerDbm, inputPowerDbm,
    noise, noiseFigureDb, noisePowerDbm: noisePowerDbm_, snrDb: noise ? rxPowerDbm - noisePowerDbm_ : null,
    pathLengthM, delaySamples, delaySeconds, phaseDeg, cfoHz,
    sc16, rxFullScaleDbm, clippedSamples, warnings,
  };
  return { info, samples: output, sc16: codes };
}
