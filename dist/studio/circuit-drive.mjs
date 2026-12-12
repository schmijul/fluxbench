// One common parameter validator for the browser and the ngspice deck builder.
// Components must already be normalized by the caller.
export function stimulus({ parts, source, frequency = 1000, duration = 0.001, waveform = 'sine' }) {
  const item = parts.find((p) => p.id === source && 'VI'.includes(p.id[0]));
  if (!item) throw Error('Select a voltage or current source for the transient.');
  if (!Number.isFinite(duration) || duration < 1e-12 || duration > 60)
    throw Error('Choose a duration between 1 ps and 60 s.');
  if (
    !Number.isFinite(frequency) ||
    frequency <= 0 ||
    frequency * duration > 32 ||
    frequency * duration < 0.01
  )
    throw Error('Capture between 0.01 and 32 periods. Adjust the duration or the drive frequency.');
  if (!['sine', 'pulse'].includes(waveform)) throw Error('Choose a sine or pulse drive.');
  const { id, a, b, value } = item;
  const period = 1 / frequency;
  const rise = period / 16;
  const sine = waveform === 'sine';
  const shape = sine
    ? 'SIN(0 ' + value + ' ' + frequency + ')'
    : 'PULSE(0 ' + value + ' 0 ' + rise + ' ' + rise + ' ' + (period / 2 - rise) + ' ' + period + ')';
  return {
    card: [id, a, b, shape].join(' '),
    note:
      id +
      ' · ' +
      frequency +
      ' Hz ' +
      (sine ? 'sine with zero offset.' : 'pulse with 50% duty and rise/fall of 1/16 period.') +
      ' Other drives stay at DC.',
    valueAt(t) {
      if (sine) return value * Math.sin(2 * Math.PI * frequency * t);
      const phase = t % period;
      return value * Math.max(0, Math.min(1, phase / rise, 1 + (period / 2 - phase) / rise));
    },
  };
}
