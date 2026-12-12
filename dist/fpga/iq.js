const MAX_SAMPLES = 8192;
const INT16_MIN = -32768;
const INT16_MAX = 32767;
const FULL_SCALE = 32768;

function integer(value, label) {
  if (!Number.isInteger(value)) throw new TypeError(`${label} must be an integer.`);
  return value;
}

function int16(value, label) {
  integer(value, label);
  if (value < INT16_MIN || value > INT16_MAX) {
    throw new RangeError(`${label} must be between ${INT16_MIN} and ${INT16_MAX}.`);
  }
  return value;
}

function validateSamples(samples, label = "samples") {
  if (!Array.isArray(samples)) throw new TypeError(`${label} must be an array of I/Q pairs.`);
  if (samples.length > MAX_SAMPLES) throw new RangeError(`${label} cannot contain more than ${MAX_SAMPLES} samples.`);
  return samples.map((sample, index) => {
    if (!Array.isArray(sample) || sample.length !== 2) {
      throw new TypeError(`${label}[${index}] must be an [I, Q] pair.`);
    }
    return [int16(sample[0], `${label}[${index}][0]`), int16(sample[1], `${label}[${index}][1]`)];
  });
}

/** Parse a two-column signed 16-bit I/Q CSV file. A conventional I,Q header is optional. */
export function parseIqCsv(text) {
  if (typeof text !== "string") throw new TypeError("I/Q CSV input must be text.");

  const samples = [];
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/);
  let sawDataOrHeader = false;
  for (let index = 0; index < lines.length; index += 1) {
    const raw = lines[index].trim();
    if (!raw) continue;
    const fields = raw.split(",").map((field) => field.trim());
    if (!sawDataOrHeader && fields.length === 2
      && /^(?:i|in[_ -]?phase|real)$/i.test(fields[0])
      && /^(?:q|quadrature|imag(?:inary)?)$/i.test(fields[1])) {
      sawDataOrHeader = true;
      continue;
    }
    sawDataOrHeader = true;
    if (fields.length !== 2) throw new TypeError(`CSV line ${index + 1} must contain exactly two columns (I,Q).`);
    const pair = fields.map((field, lane) => {
      if (!/^[+-]?\d+$/.test(field)) {
        throw new TypeError(`CSV line ${index + 1} ${lane === 0 ? "I" : "Q"} value must be a signed integer.`);
      }
      return int16(Number(field), `CSV line ${index + 1} ${lane === 0 ? "I" : "Q"} value`);
    });
    samples.push(pair);
    if (samples.length > MAX_SAMPLES) throw new RangeError(`I/Q input cannot contain more than ${MAX_SAMPLES} samples.`);
  }
  return samples;
}

/** Parse interleaved little-endian signed 16-bit I,Q (sc16) bytes. */
export function parseIqSc16(arrayBuffer) {
  let buffer;
  let byteOffset = 0;
  let byteLength;
  if (arrayBuffer instanceof ArrayBuffer
    || (typeof SharedArrayBuffer !== "undefined" && arrayBuffer instanceof SharedArrayBuffer)) {
    buffer = arrayBuffer;
    byteLength = arrayBuffer.byteLength;
  } else if (ArrayBuffer.isView(arrayBuffer)) {
    buffer = arrayBuffer.buffer;
    byteOffset = arrayBuffer.byteOffset;
    byteLength = arrayBuffer.byteLength;
  } else {
    throw new TypeError("sc16 input must be an ArrayBuffer or byte view.");
  }
  if (byteLength % 4 !== 0) throw new RangeError("sc16 input length must be a multiple of four bytes (one I/Q pair). ");
  const count = byteLength / 4;
  if (count > MAX_SAMPLES) throw new RangeError(`I/Q input cannot contain more than ${MAX_SAMPLES} samples.`);

  const view = new DataView(buffer, byteOffset, byteLength);
  const samples = new Array(count);
  for (let index = 0; index < count; index += 1) {
    samples[index] = [view.getInt16(index * 4, true), view.getInt16(index * 4 + 2, true)];
  }
  return samples;
}

export function fftRadix2(real, imag, inverse = false) {
  const length = real.length;
  for (let index = 1, reversed = 0; index < length; index += 1) {
    let bit = length >> 1;
    while (reversed & bit) {
      reversed ^= bit;
      bit >>= 1;
    }
    reversed ^= bit;
    if (index < reversed) {
      [real[index], real[reversed]] = [real[reversed], real[index]];
      [imag[index], imag[reversed]] = [imag[reversed], imag[index]];
    }
  }

  for (let width = 2; width <= length; width *= 2) {
    const angle = (inverse ? 2 : -2) * Math.PI / width;
    const stepReal = Math.cos(angle);
    const stepImag = Math.sin(angle);
    const half = width >> 1;
    for (let start = 0; start < length; start += width) {
      let twiddleReal = 1;
      let twiddleImag = 0;
      for (let offset = 0; offset < half; offset += 1) {
        const even = start + offset;
        const odd = even + half;
        const oddReal = real[odd] * twiddleReal - imag[odd] * twiddleImag;
        const oddImag = real[odd] * twiddleImag + imag[odd] * twiddleReal;
        real[odd] = real[even] - oddReal;
        imag[odd] = imag[even] - oddImag;
        real[even] += oddReal;
        imag[even] += oddImag;
        const nextReal = twiddleReal * stepReal - twiddleImag * stepImag;
        twiddleImag = twiddleReal * stepImag + twiddleImag * stepReal;
        twiddleReal = nextReal;
      }
    }
  }
  if (inverse) {
    for (let index = 0; index < length; index += 1) {
      real[index] /= length;
      imag[index] /= length;
    }
  }
}

// Bluestein's algorithm keeps the public spectrum useful for any record length,
// while the actual transforms remain O(n log n) radix-2 FFTs.
function fft(realInput, imagInput) {
  const length = realInput.length;
  if (length === 0) return [[], []];
  if ((length & (length - 1)) === 0) {
    const real = [...realInput];
    const imag = [...imagInput];
    fftRadix2(real, imag);
    return [real, imag];
  }

  let convolutionLength = 1;
  while (convolutionLength < length * 2 - 1) convolutionLength *= 2;
  const ar = new Array(convolutionLength).fill(0);
  const ai = new Array(convolutionLength).fill(0);
  const br = new Array(convolutionLength).fill(0);
  const bi = new Array(convolutionLength).fill(0);
  for (let index = 0; index < length; index += 1) {
    const angle = Math.PI * index * index / length;
    const cosine = Math.cos(angle);
    const sine = Math.sin(angle);
    ar[index] = realInput[index] * cosine + imagInput[index] * sine;
    ai[index] = imagInput[index] * cosine - realInput[index] * sine;
    br[index] = cosine;
    bi[index] = sine;
    if (index !== 0) {
      br[convolutionLength - index] = cosine;
      bi[convolutionLength - index] = sine;
    }
  }
  fftRadix2(ar, ai);
  fftRadix2(br, bi);
  for (let index = 0; index < convolutionLength; index += 1) {
    const real = ar[index] * br[index] - ai[index] * bi[index];
    ai[index] = ar[index] * bi[index] + ai[index] * br[index];
    ar[index] = real;
  }
  fftRadix2(ar, ai, true);

  const real = new Array(length);
  const imag = new Array(length);
  for (let index = 0; index < length; index += 1) {
    const angle = Math.PI * index * index / length;
    const cosine = Math.cos(angle);
    const sine = Math.sin(angle);
    real[index] = ar[index] * cosine + ai[index] * sine;
    imag[index] = ai[index] * cosine - ar[index] * sine;
  }
  return [real, imag];
}

/** Return an FFT-shifted complex spectrum normalized to signed-int16 full scale. */
export function spectrum(samples, sampleRateHz) {
  const values = validateSamples(samples);
  if (!Number.isFinite(sampleRateHz) || sampleRateHz <= 0) {
    throw new RangeError("sampleRateHz must be a positive finite number.");
  }
  if (values.length === 0) return [];

  const [real, imag] = fft(values.map((pair) => pair[0]), values.map((pair) => pair[1]));
  const length = values.length;
  const firstBin = -Math.floor(length / 2);
  return Array.from({ length }, (_, offset) => {
    const signedBin = firstBin + offset;
    const fftBin = (signedBin + length) % length;
    const normalized = Math.hypot(real[fftBin], imag[fftBin]) / (length * FULL_SCALE);
    return {
      frequencyHz: signedBin * sampleRateHz / length,
      dbfs: 20 * Math.log10(Math.max(normalized, Number.EPSILON)),
    };
  });
}

/** Independent numerical model of the causal [1,4,6,4,1]/16 FIR. */
export function firReference(samples) {
  const values = validateSamples(samples);
  const coefficients = [1, 4, 6, 4, 1];
  return values.map((_, index) => [0, 1].map((lane) => {
    let sum = 0;
    for (let tap = 0; tap < coefficients.length; tap += 1) {
      if (index >= tap) sum += coefficients[tap] * values[index - tap][lane];
    }
    return Math.floor(sum / 16);
  }));
}

function samePair(actual, expected) {
  return Array.isArray(actual) && actual.length === 2
    && actual[0] === expected[0] && actual[1] === expected[1];
}

function comparisonFailure(compared, cycle, field, expected, actual) {
  return {
    passed: false,
    compared,
    message: `FIR mismatch at cycle ${cycle} (${field}).`,
    firstMismatch: { cycle, field, expected, actual },
  };
}

/** Strictly compare simulator timing, valid markers, stimulus and both FIR lanes. */
export function compareFir(samples, cycles, resetCycles) {
  const values = validateSamples(samples);
  integer(resetCycles, "resetCycles");
  if (resetCycles < 1) throw new RangeError("resetCycles must be at least one.");
  if (!Array.isArray(cycles)) throw new TypeError("cycles must be an array.");
  if (values.length === 0) return {
    passed: false,
    compared: 0,
    message: "FIR reference not checked: no input samples.",
    firstMismatch: null,
  };
  const reference = firReference(values);
  const requiredCycles = resetCycles + values.length;
  let compared = 0;

  for (let index = 0; index < Math.max(cycles.length, requiredCycles); index += 1) {
    const actual = cycles[index];
    const expectedReset = index < resetCycles;
    const sampleIndex = index - resetCycles;
    const expectedInput = sampleIndex >= 0 && sampleIndex < values.length ? values[sampleIndex] : null;
    const expectedOutput = sampleIndex >= 0 && sampleIndex < reference.length ? reference[sampleIndex] : null;
    if (!actual || typeof actual !== "object") {
      return comparisonFailure(compared, index, "cycle", { cycle: index, reset: expectedReset, input: expectedInput, output: expectedOutput }, actual ?? null);
    }
    if (actual.cycle !== index) return comparisonFailure(compared, index, "cycle", index, actual.cycle);
    if (actual.reset !== expectedReset) return comparisonFailure(compared, index, "reset", expectedReset, actual.reset);
    if (expectedInput === null ? actual.input !== null : !samePair(actual.input, expectedInput)) {
      return comparisonFailure(compared, index, "input", expectedInput, actual.input ?? null);
    }
    if (expectedOutput === null ? actual.output !== null : !samePair(actual.output, expectedOutput)) {
      const field = expectedOutput !== null && Array.isArray(actual.output)
        ? (actual.output[0] !== expectedOutput[0] ? "output.i" : "output.q")
        : "output.valid";
      return comparisonFailure(compared, index, field, expectedOutput, actual.output ?? null);
    }
    if (expectedOutput !== null) compared += 1;
  }

  return {
    passed: true,
    compared,
    message: `FIR reference matched ${compared} sample${compared === 1 ? "" : "s"} across ${cycles.length} cycles.`,
    firstMismatch: null,
  };
}
