/**
 * Educational binary (32,16) LDPC and polar codes. No standard rate matching,
 * interleaver or CRC. Blocks never cross packet boundaries. Decoders accept
 * hard decisions or signed bit reliabilities (positive for zero).
 */
const N = 32,
  K = 16;
export function informationBits(capacity) {
  if (capacity < N)
    throw new RangeError('Block coding needs ≥32 mapped bits per symbol. Increase FFT size or modulation.');
  return K * Math.floor(capacity / N);
}

// Quasi-cyclic LDPC: H = [A B] with two 16x16 weight-three circulants.
// The disjoint cyclic difference sets preclude 4-cycles. B is invertible.
const checks = Array.from({ length: K }, (_, i) => [
  i,
  (i + 1) % K,
  (i + 4) % K,
  K + i,
  K + ((i + 2) % K),
  K + ((i + 7) % K),
]);
const columns = checks.flat();
function ldpcGenerator() {
  const rows = checks.map((check) => Uint8Array.from({ length: N }, (_, j) => Number(check.includes(j))));
  for (let i = 0; i < K; i++) {
    const pivot = rows.findIndex((row, r) => r >= i && row[i + K]);
    if (pivot < 0) throw new Error('Singular LDPC parity matrix.');
    [rows[pivot], rows[i]] = [rows[i], rows[pivot]];
    for (let r = 0; r < K; r++)
      if (r !== i && rows[r][K + i]) for (let j = 0; j < N; j++) rows[r][j] ^= rows[i][j];
  }
  return rows.map((row) => row.slice(0, K));
}
const generator = ldpcGenerator();

function encodeLdpc(bits, out) {
  out.set(bits);
  for (let i = 0; i < K; i++) {
    let v = 0;
    for (let j = 0; j < K; j++) v ^= bits[j] & generator[i][j];
    out[K + i] = v;
  }
}
function valid(word) {
  for (const row of checks) {
    let v = 0;
    for (let j = 0; j < row.length; j++) v ^= word[row[j]];
    if (v) return false;
  }
  return true;
}
function decodeLdpc(input, out, soft) {
  if (!soft && valid(input)) {
    out.set(input.subarray(0, K));
    return;
  }
  const msg = new Float64Array(columns.length),
    belief = new Float64Array(N);
  const word = new Uint8Array(N);
  for (let i = 0; i < N; i++) belief[i] = soft ? input[i] : 1 - 2 * input[i];
  // Layered normalized min-sum. Each check excludes a variable's own message.
  for (let iter = 0; iter < 10; iter++) {
    for (let j = 0; j < columns.length; j += 6) {
      let sign = 1,
        min = Infinity,
        second = Infinity;
      for (let k = j; k < j + 6; k++) {
        const col = columns[k],
          llr = belief[col] - msg[k];
        belief[col] = llr;
        if (llr < 0) sign = -sign;
        const v = Math.abs(llr);
        if (v < min) {
          second = min;
          min = v;
        } else if (v < second) second = v;
      }
      for (let k = j; k < j + 6; k++) {
        const col = columns[k],
          llr = belief[col],
          mag = Math.abs(llr) === min ? second : min;
        msg[k] = sign * (llr < 0 ? -1 : 1) * 0.8 * mag;
        belief[col] += msg[k];
      }
    }
    for (let i = 0; i < N; i++) word[i] = Number(belief[i] < 0);
    if (valid(word)) break;
  }
  out.set(word.subarray(0, K));
}

// Frozen set for binary erasure channel with erasure probability 1/2.
let erasure = [0.5];
while (erasure.length < N) erasure = erasure.flatMap((p) => [p * (2 - p), p * p]);
const active = Array.from(erasure.keys())
  .sort((a, b) => erasure[a] - erasure[b])
  .slice(0, K)
  .sort((a, b) => a - b);
const frozen = Array.from({ length: N }, (_, i) => !active.includes(i));
function encodePolar(bits, out) {
  for (let j = 0; j < K; j++) out[active[j]] = bits[j];
  for (let step = 1; step < N; step *= 2) {
    for (let i = 0; i < N; i += 2 * step) for (let j = i; j < i + step; j++) out[j] ^= out[j + step];
  }
}
function decodePolar(input, out, soft) {
  const llr = new Float64Array(2 * N),
    partial = new Uint8Array(N);
  for (let i = 0; i < N; i++) llr[i] = soft ? input[i] : 1 - 2 * input[i];
  let p = 0;
  // Successive cancellation, min-sum f and exact g. Children share workspace.
  function visit(start, width, offset) {
    if (width === 1) {
      if (!frozen[start]) out[p++] = partial[start] = Number(llr[offset] < 0);
      return;
    }
    const half = width / 2,
      child = offset + width;
    for (let i = 0; i < half; i++) {
      const a = llr[offset + i],
        b = llr[offset + half + i];
      llr[child + i] = Math.sign(a * b) * Math.min(Math.abs(a), Math.abs(b));
    }
    visit(start, half, child);
    for (let i = 0; i < half; i++)
      llr[child + i] = llr[offset + half + i] + (1 - 2 * partial[start + i]) * llr[offset + i];
    visit(start + half, half, child);
    for (let i = start; i < start + half; i++) partial[i] ^= partial[i + half];
  }
  visit(0, N, 0);
}

export function codeFor(code) {
  const forward = code === 'ldpc' ? encodeLdpc : encodePolar;
  const inverse = code === 'ldpc' ? decodeLdpc : decodePolar;
  return {
    informationBits,
    encode(bits) {
      const out = new Uint8Array(bits.length * 2);
      for (let j = 0; j < bits.length; j += K)
        forward(bits.subarray(j, j + K), out.subarray(2 * j, 2 * j + N));
      return out;
    },
    decode(bits, soft = false) {
      const out = new Uint8Array(informationBits(bits.length));
      for (let j = 0; j < out.length; j += K)
        inverse(bits.subarray(2 * j, 2 * j + N), out.subarray(j, j + K), soft);
      return out;
    },
  };
}
