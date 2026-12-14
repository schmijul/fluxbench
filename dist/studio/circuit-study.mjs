// Identical trial sets for the native and browser solvers. Each evaluation is
// an AC magnitude at one frequency. Only the selected R/L/C changes for sizing.
export const studies = ['mc', 'sensitivity', 'size'];
export function* study({ mode, parts, hz = 1000, tolerance = 5, tune, target = 0.5 }) {
  if (!Number.isFinite(hz) || hz < 1e-6 || hz > 1e15)
    throw Error('Use a test frequency between 1 µHz and 1 PHz.');
  const points = [];
  if (mode === 'mc') {
    if (!Number.isFinite(tolerance) || tolerance < 0 || tolerance >= 100)
      throw Error('Use a tolerance between 0 and 99%.');
    let seed = 1234567;
    for (let i = 1; i <= 128; i++) {
      const trial = parts.map((p) =>
        'RLC'.includes(p.id[0])
          ? {
              ...p,
              value:
                p.value *
                (1 + ((2 * ((seed = (seed * 16807) % 2147483647) / 2147483647) - 1) * tolerance) / 100),
            }
          : p,
      );
      const value = yield trial;
      points.push([i, value]);
    }
    return {
      points,
      axis: 'trial',
      unit: 'V',
      note:
        '128 seeded uniform trials, independent R/L/C values at ±' +
        tolerance +
        '%. AC magnitude at ' +
        hz +
        ' Hz.',
    };
  }
  const part = parts.find((p) => p.id === tune && 'RLC'.includes(p.id[0]));
  if (!part) throw Error('Choose a resistor, inductor or capacitor.');
  const unit = { R: 'Ω', L: 'H', C: 'F' }[tune[0]];
  const trial = (value) => parts.map((p) => (p === part ? { ...p, value } : p));
  const title = tune + ' · AC magnitude at ' + hz + ' Hz. ';
  if (mode === 'sensitivity') {
    for (let pct = -5; pct <= 5; pct++) {
      const v = yield trial(part.value * (1 + pct / 100));
      points.push([pct, v]);
    }
    const nominal = points[5][1];
    if (nominal === 0) throw Error('Sensitivity is undefined for a zero nominal output.');
    const sensitivity = (points[6][1] - points[4][1]) / (0.02 * nominal);
    return {
      points,
      axis: '%',
      unit: 'V',
      sensitivity,
      note:
        title +
        'A 1% increase changes output by approximately ' +
        Number(sensitivity.toPrecision(5)) +
        '% near the nominal value.',
    };
  }
  if (mode !== 'size' || !Number.isFinite(target) || target <= 0 || target > 1e9)
    throw Error('Enter a positive target AC magnitude up to 1 GV.');
  // Log sampling catches multiple crossings. Refine the closest bracket to
  // nominal, then verify the suggested value before exposing it for use.
  let bracket = null,
    best = [0, Infinity];
  for (let j = -12; j <= 12; j++) {
    const value = part.value * 10 ** (j / 6);
    if (value < 1e-15 || value > 1e12) continue;
    const gain = yield trial(value);
    const prev = points.at(-1);
    points.push([value, gain]);
    if (Math.abs(gain - target) < Math.abs(best[1] - target)) best = [value, gain];
    if (
      prev &&
      (prev[1] - target) * (gain - target) <= 0 &&
      (!bracket || Math.abs(j - 0.5) < bracket.distance)
    )
      bracket = { left: prev, right: [value, gain], distance: Math.abs(j - 0.5) };
  }
  const toleranceV = target * 1e-6;
  if (bracket) {
    let { left, right } = bracket;
    for (let i = 0; i < 32 && Math.abs(best[1] - target) > toleranceV; i++) {
      const value = Math.sqrt(left[0] * right[0]);
      const gain = yield trial(value);
      if (Math.abs(gain - target) < Math.abs(best[1] - target)) best = [value, gain];
      if ((left[1] - target) * (gain - target) <= 0) right = [value, gain];
      else left = [value, gain];
    }
  }
  if (Math.abs(best[1] - target) > toleranceV)
    throw Error(
      'No verified target crossing within 0.01× to 100× the nominal value. Change the target or part.',
    );
  return {
    points,
    axis: unit,
    unit: 'V',
    recommended: best[0],
    achieved: best[1],
    note:
      title +
      'Set ' +
      tune +
      ' to ' +
      Number(best[0].toPrecision(8)) +
      ' ' +
      unit +
      ' for ' +
      Number(best[1].toPrecision(7)) +
      ' V.',
  };
}
