/** Normalized interleaved I/Q at the Workbench's signed little-endian SC16 boundary. */
export const MAX_PAIRS = 8192;
export const MAX_TYPED_PAIRS = 4096;
export const MAX_TONES = 8;

export function parsePairs(text) {
  const pairs = [];
  for (const [index, raw] of text.split(/\r?\n/).entries()) {
    const line = raw.trim();
    if (!line) continue;
    const fields = line.split(/\s*[,;]\s*|\s+/);
    if (fields.length !== 2 || fields.some(f => !f || !Number.isFinite(Number(f))))
      throw Error('Expected an I,Q pair on line ' + (index + 1));
    pairs.push(fields.map(Number));
    if (pairs.length > MAX_TYPED_PAIRS) throw Error('Use up to 4,096 typed pairs.');
  }
  if (!pairs.length) throw Error('Enter at least one I,Q pair.');
  return pairs;
}

export const pairsToText = pairs => pairs.map(pair => pair.join(',')).join('\n');
export const clipNotice = n => n ? n + (n === 1 ? ' pair clipped.' : ' pairs clipped.') : '';

export function samplesToSc16(samples) {
  if (!samples.length || samples.length % 2 || samples.length > 2 * MAX_PAIRS)
    throw Error('Use 1 to 8,192 complete I/Q pairs.');
  const bytes = new Uint8Array(samples.length * 2);
  const view = new DataView(bytes.buffer);
  let clippedPairs = 0;
  for (let i = 0; i < samples.length; i++) {
    const value = samples[i];
    if (!Number.isFinite(value)) throw Error('Expected finite I/Q samples.');
    if (i % 2 === 0 && (Math.abs(value) > 1 || Math.abs(samples[i + 1]) > 1)) clippedPairs++;
    view.setInt16(2 * i, Math.max(-32768, Math.min(32767, Math.round(32768 * value))), true);
  }
  return {bytes, clippedPairs};
}

export function pairsToSc16(pairs) {
  if (pairs.length > MAX_TYPED_PAIRS || pairs.some(pair => !Array.isArray(pair) || pair.length !== 2))
    throw Error('Expected at most 4,096 I/Q pairs.');
  return samplesToSc16(pairs.flat());
}

export function generateTones({tones, sampleRate, length}) {
  if (!Number.isInteger(length) || length < 1 || length > MAX_PAIRS)
    throw Error('Use a length of 1 to 8,192 pairs.');
  if (!Number.isInteger(sampleRate) || sampleRate < 2001 || sampleRate > 100000000)
    throw Error('Check the sample rate.');
  if (!Array.isArray(tones) || !tones.length || tones.length > MAX_TONES)
    throw Error('Use 1 to 8 tones.');
  const samples = new Float64Array(2 * length);
  for (const {frequencyHz, amplitudeDbfs, phaseDeg} of tones) {
    if (![frequencyHz, amplitudeDbfs, phaseDeg].every(Number.isFinite))
      throw Error('Enter a finite frequency, level and phase for each tone.');
    if (Math.abs(frequencyHz) >= sampleRate / 2)
      throw Error('Tone frequency must be within the Nyquist interval.');
    const amplitude = 10 ** (amplitudeDbfs / 20);
    if (!Number.isFinite(amplitude)) throw Error('Tone amplitude is too large.');
    for (let n = 0; n < length; n++) {
      const phase = 2 * Math.PI * (frequencyHz * n / sampleRate + (phaseDeg % 360) / 360);
      samples[2 * n] += amplitude * Math.cos(phase);
      samples[2 * n + 1] += amplitude * Math.sin(phase);
    }
  }
  return samples;
}
