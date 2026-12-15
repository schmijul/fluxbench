import {fftRadix2} from '../fpga/iq.js';

const FFT_SIZE = 64;
const PREFIX = 16;
const SYMBOL_SIZE = FFT_SIZE + PREFIX;
const BINS = Array.from({length: 48}, (_, index) => index < 24 ? index + 40 : index - 23);
const SYMBOL_BYTES = BINS.length / 4;
const MAGIC = [0x46, 0x42, 0x4f, 0x31]; // FBO1
const LENGTH_OFFSET = MAGIC.length;
const HEADER_BYTES = LENGTH_OFFSET + 1;
const CRC_BYTES = 4;
export const MAX_OFDM_TEXT_BYTES = 96;

function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) {
      crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export function encodeOfdmPacket(text) {
  const payload = new TextEncoder().encode(text);
  if (!payload.length || payload.length > MAX_OFDM_TEXT_BYTES) {
    throw new RangeError(`Enter 1–${MAX_OFDM_TEXT_BYTES} UTF-8 bytes for the OFDM packet.`);
  }

  const payloadEnd = HEADER_BYTES + payload.length;
  const frame = new Uint8Array(Math.ceil((payloadEnd + CRC_BYTES) / SYMBOL_BYTES) * SYMBOL_BYTES);
  frame.set(MAGIC);
  frame[LENGTH_OFFSET] = payload.length;
  frame.set(payload, HEADER_BYTES);
  new DataView(frame.buffer).setUint32(payloadEnd, crc32(frame.subarray(0, payloadEnd)));

  const samples = [];
  for (let offset = 0; offset < frame.length; offset += SYMBOL_BYTES) {
    const real = new Float64Array(FFT_SIZE), imag = new Float64Array(FFT_SIZE);
    for (const [index, bin] of BINS.entries()) {
      const bits = frame[offset + (index >> 2)] >> (6 - 2 * (index % 4));
      real[bin] = bits & 2 ? -.75 : .75;
      imag[bin] = bits & 1 ? -.75 : .75;
    }
    fftRadix2(real, imag, true);
    for (let n = -PREFIX; n < FFT_SIZE; n++) {
      const index = (n + FFT_SIZE) % FFT_SIZE;
      // Use binary fractions that round-trip exactly through SC16 and JSON.
      samples.push([Math.round(real[index] * 32768) / 32768 || 0,
        Math.round(imag[index] * 32768) / 32768 || 0]);
    }
  }
  return samples;
}

/** Decode one complete, sample-aligned frame through a real scalar-gain path. */
export function decodeOfdmPacket(samples) {
  if (!samples.length || samples.length % SYMBOL_SIZE ||
    samples.length > Math.ceil((HEADER_BYTES + MAX_OFDM_TEXT_BYTES + CRC_BYTES) / SYMBOL_BYTES) * SYMBOL_SIZE) return null;

  const frame = new Uint8Array(samples.length / SYMBOL_SIZE * SYMBOL_BYTES);
  for (let start = 0; start < samples.length; start += SYMBOL_SIZE) {
    const real = new Float64Array(FFT_SIZE), imag = new Float64Array(FFT_SIZE);
    for (let n = 0; n < FFT_SIZE; n++) {
      [real[n], imag[n]] = samples[start + PREFIX + n];
    }
    fftRadix2(real, imag);
    const offset = start / SYMBOL_SIZE * SYMBOL_BYTES;
    for (const [index, bin] of BINS.entries()) {
      const bits = (real[bin] < 0 ? 2 : 0) | (imag[bin] < 0 ? 1 : 0);
      frame[offset + (index >> 2)] |= bits << (6 - 2 * (index % 4));
    }
  }

  if (!MAGIC.every((value, index) => frame[index] === value)) return null;
  const length = frame[LENGTH_OFFSET];
  const payloadEnd = HEADER_BYTES + length;
  if (!length || length > MAX_OFDM_TEXT_BYTES ||
    Math.ceil((payloadEnd + CRC_BYTES) / SYMBOL_BYTES) * SYMBOL_BYTES !== frame.length) return null;
  const checksum = new DataView(frame.buffer).getUint32(payloadEnd);
  if (checksum !== crc32(frame.subarray(0, payloadEnd))) return null;

  try {
    return new TextDecoder('utf-8', {fatal: true, ignoreBOM: true}).decode(frame.subarray(HEADER_BYTES, payloadEnd));
  } catch {
    return null;
  }
}
