/**
 * Exact first-order RC fixture with an ideal piecewise-constant voltage source.
 * Call drive at each source edge and sample at the requested ADC times.
 */
export function createRcSampler({
  resistanceOhms,
  capacitanceFarads,
  initialVolts = 0,
  groundedInput = false,
} = {}) {
  const tauSeconds = resistanceOhms * capacitanceFarads;
  if (!Number.isFinite(resistanceOhms) || resistanceOhms <= 0 ||
      !Number.isFinite(capacitanceFarads) || capacitanceFarads <= 0 ||
      !Number.isFinite(tauSeconds) || tauSeconds <= 0) {
    throw new RangeError('RC resistance, capacitance and time constant must be finite and positive.');
  }
  if (!Number.isFinite(initialVolts) || typeof groundedInput !== 'boolean') {
    throw new TypeError('Expected finite initialVolts and boolean groundedInput.');
  }

  let edgeTimeUs = 0;
  let latestTimeUs = 0;
  let edgeVolts = initialVolts;
  let inputVolts = 0;

  function sample(timeUs) {
    if (!Number.isSafeInteger(timeUs) || timeUs < latestTimeUs) {
      throw new RangeError('RC timeUs must be a nondecreasing nonnegative safe integer.');
    }
    latestTimeUs = timeUs;
    const age = ((timeUs - edgeTimeUs) / 1e6) / tauSeconds;
    return edgeVolts * Math.exp(-age) + inputVolts * -Math.expm1(-age);
  }

  function drive(timeUs, volts) {
    if (!Number.isFinite(volts)) throw new TypeError('Expected a finite drive voltage.');
    const atEdge = sample(timeUs);
    const nextInputVolts = groundedInput ? 0 : volts;
    if (inputVolts !== nextInputVolts) {
      edgeTimeUs = timeUs;
      edgeVolts = atEdge;
      inputVolts = nextInputVolts;
    }
  }

  return { drive, sample };
}
