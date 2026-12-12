import { simulate, constellationTable, defaults as ofdm } from './ofdm.mjs';

export const defaults = { source: 'example', epochs: 12, testSeed: 93 };
const width = 12,
  stride = 7;
const format = 'fluxbench-iq-mlp-v1';

export function checkModel(model) {
  if (
    model?.format !== format ||
    !Array.isArray(model.weights) ||
    model.weights.length !== width * stride ||
    !model.weights.every((x) => Number.isFinite(x) && Math.abs(x) <= 100) ||
    !Number.isInteger(model.trainSeed) ||
    model.trainSeed < 1 ||
    model.trainSeed > 4294967295
  )
    throw Error('Expected a Fluxbench I/Q equalizer with 84 finite weights.');
  return model;
}

// A two-output residual MLP. Time-domain IQ imbalance couples subcarriers
// k and -k. Both complex observations are available at inference.
function predict(weights, input, hidden) {
  let a = input[0],
    b = input[1];
  for (let n = 0; n < width; n++) {
    const i = n * stride;
    let v = weights[i + 4];
    for (let k = 0; k < 4; k++) v += weights[i + k] * input[k];
    hidden[n] = Math.tanh(v);
    a += weights[i + 5] * hidden[n];
    b += weights[i + 6] * hidden[n];
  }
  return [a, b];
}
function dataset(config, capture) {
  if (config.symbols * config.fft > 8192)
    throw Error('Reduce the OFDM frame to at most 8,192 FFT bins across all data symbols.');
  if (config.code !== 'none') throw Error('Turn off FEC in the OFDM lab to measure uncoded BER.');
  const result = simulate(config, capture);
  const { constellation, reference, carriers, txBits } = result;
  const count = carriers.length,
    bits = Math.log2(config.modulation);
  if (!count || count * config.symbols !== constellation.length)
    throw Error('Choose a frame with data carriers.');
  const rows = constellation.map(([a, b], p) => {
    const j = p % count,
      mirror = p - j + count - j - 1;
    if (carriers[j] !== -carriers[count - j - 1]) throw Error('Expected symmetric carriers.');
    let sent = 0;
    for (let k = 0; k < bits; k++) sent = sent * 2 + txBits[p * bits + k];
    return { input: [a, b, ...constellation[mirror]], target: reference[sent], sent };
  });
  return { rows, metrics: result.metrics };
}
function learn(rows, epochs, seed, onEpoch) {
  const weights = Array.from({ length: width * stride }, (_, i) =>
    i % stride >= 4 ? 0 : 0.32 * Math.sin((i + 1) * 23.81),
  );
  const history = [],
    hidden = new Float64Array(width);
  let state = seed;
  for (let epoch = 0; epoch < epochs; epoch++) {
    let loss = 0,
      energy = 0;
    const rate = 0.024 / (1 + epoch);
    for (let r = rows.length - 1; r > 0; r--) {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      const j = Math.floor((state / 4294967296) * (r + 1));
      [rows[r], rows[j]] = [rows[j], rows[r]];
    }
    for (const { input, target } of rows) {
      const [a, b] = predict(weights, input, hidden);
      const x = a - target[0],
        y = b - target[1];
      loss += x * x + y * y;
      energy += target[0] ** 2 + target[1] ** 2;
      const eta = rate / Math.max(1, Math.hypot(x, y));
      for (let n = 0; n < width; n++) {
        const i = n * stride;
        const g = (1 - hidden[n] ** 2) * (weights[i + 5] * x + weights[i + 6] * y) * eta;
        for (let k = 0; k < 4; k++) weights[i + k] -= g * input[k];
        weights[i + 4] -= g;
        weights[i + 5] -= eta * x * hidden[n];
        weights[i + 6] -= eta * y * hidden[n];
      }
    }
    history.push(100 * Math.sqrt(loss / energy));
    onEpoch?.(epoch + 1, history.at(-1));
  }
  return { history, model: checkModel({ format, weights, trainSeed: seed }) };
}

export function experiment(settings = {}, signal = {}, onEpoch = null, model = null, capture = null) {
  const { source, epochs, testSeed } = { ...defaults, ...settings };
  if (
    !['example', 'project'].includes(source) ||
    !Number.isInteger(epochs) ||
    epochs < 1 ||
    epochs > 60 ||
    !Number.isInteger(testSeed) ||
    testSeed < 1 ||
    testSeed > 4294967295
  )
    throw Error('Check source, epoch count and test seed.');
  const config = {
    ...ofdm,
    ...(source === 'example'
      ? { iqGain: 2.5, iqPhase: 9, correctCfo: false, estimator: 'none', equalizer: 'none' }
      : signal),
  };
  const trainSeed = model ? checkModel(model).trainSeed : config.seed;
  if (trainSeed === testSeed) throw Error('Test and training seeds must differ.');
  const learned = model
    ? { model, history: [] }
    : learn(dataset(config, null).rows, epochs, trainSeed, onEpoch);
  const { rows, metrics } = dataset({ ...config, seed: testSeed }, capture);
  const { slice } = constellationTable(config.modulation);
  const hidden = new Float64Array(width);
  let loss = 0,
    energy = 0,
    errors = 0;
  const before = [],
    after = [];
  for (const { input, target, sent } of rows) {
    const [a, b] = predict(learned.model.weights, input, hidden);
    loss += (a - target[0]) ** 2 + (b - target[1]) ** 2;
    energy += target[0] ** 2 + target[1] ** 2;
    let diff = slice(a, b) ^ sent;
    while (diff) {
      errors++;
      diff &= diff - 1;
    }
    before.push(input.slice(0, 2));
    after.push([a, b]);
  }
  return {
    ...learned,
    config,
    testSeed,
    trainSeed,
    before,
    after,
    baseline: metrics,
    corrected: {
      errors,
      bits: metrics.bits,
      ber: errors / metrics.bits,
      evm: 100 * Math.sqrt(loss / energy),
    },
  };
}
