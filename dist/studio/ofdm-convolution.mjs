/**
 * One terminated (7,5) octal convolutional codeword per symbol. The register
 * shifts left and accepts the current bit in the LSB. Tail bits force state 0.
 * A spare trailing bit in odd-sized grids is padded with zero.
 */
export function informationBits(capacity) {
  const count = Math.floor(capacity / 2) - 2;
  if (count < 1)
    throw new RangeError(
      'Convolutional coding needs ≥6 mapped bits per symbol. Reduce guards or use larger FFT.',
    );
  return count;
}

function parity(x) {
  return (x ^ (x >> 1) ^ (x >> 2)) & 1;
}

export function encode(bits) {
  let state = 0;
  const coded = new Uint8Array(2 * (bits.length + 2));
  for (let i = 0; i < bits.length + 2; i++) {
    state = ((state << 1) | (bits[i] ?? 0)) & 7;
    coded[2 * i] = parity(state);
    coded[2 * i + 1] = parity(state & 5);
  }
  return coded;
}

/** Minimum Hamming distance, four-state hard Viterbi, full traceback. */
export function decode(coded) {
  const count = informationBits(coded.length);
  const predecessor = new Uint8Array((count + 2) * 4);
  let cost = [0, Infinity, Infinity, Infinity],
    next = new Array(4);
  for (let t = 0; t < count + 2; t++) {
    for (let state = 0; state < 4; state++) {
      const earlier = state >> 1;
      // The next state fixes the input and the LSB of the old state.
      // Both generator taps include the old MSB so switching it flips both outputs.
      const distance = (coded[2 * t] ^ parity(state)) + (coded[2 * t + 1] ^ parity(state & 5));
      const a = cost[earlier] + distance,
        b = cost[earlier + 2] + 2 - distance;
      next[state] = Math.min(a, b);
      predecessor[t * 4 + state] = a <= b ? earlier : earlier + 2;
    }
    const tmp = cost;
    cost = next;
    next = tmp;
  }
  const bits = new Uint8Array(count);
  let state = 0;
  for (let t = count + 1; t >= 0; t--) {
    if (t < count) bits[t] = state & 1;
    state = predecessor[t * 4 + state];
  }
  return bits;
}
