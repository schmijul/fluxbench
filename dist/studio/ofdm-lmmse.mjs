/**
 * Delay-domain LMMSE channel estimate from least-squares training bins.
 * Model h ~ CN(0,I/L), training noise CN(0,I/SNR), and H = Fh, where F is
 * an unnormalized partial DFT (active rows, first L columns). The posterior
 * mean is (FᴴF + L/SNR I)^−1 FᴴH_ls. The eight-sample prior is intentionally
 * short and will bias estimates for echoes outside the modeled support.
 */
export function estimate(active, cp, invSnr, real, imag) {
  const size = real.length,
    taps = Math.min(cp + 1, 8);
  const x = new Float64Array(taps),
    y = new Float64Array(taps);
  const c = new Float64Array(taps);
  for (const k of active) {
    const b = (k + size) % size;
    for (let i = 0; i < taps; i++) {
      const phase = (2 * Math.PI * k * i) / size;
      const a = Math.cos(phase),
        d = Math.sin(phase);
      x[i] += real[b] * a - imag[b] * d;
      y[i] += real[b] * d + imag[b] * a;
      c[i] += a;
    }
  }
  // With paired ±k active bins, FᴴF is real symmetric Toeplitz. Both real
  // and imaginary parts share this Cholesky factor.
  const l = new Float64Array(taps * taps);
  for (let i = 0; i < taps; i++) {
    for (let j = 0; j <= i; j++) {
      let v = c[i - j] + (i === j ? taps * invSnr : 0);
      for (let m = 0; m < j; m++) v -= l[i * taps + m] * l[j * taps + m];
      l[i * taps + j] = i === j ? Math.sqrt(v) : v / l[j * taps + j];
    }
  }
  for (const z of [x, y]) {
    for (let i = 0; i < taps; i++) {
      for (let j = 0; j < i; j++) z[i] -= l[i * taps + j] * z[j];
      z[i] /= l[i * taps + i];
    }
    for (let i = taps - 1; i >= 0; i--) {
      for (let j = i + 1; j < taps; j++) z[i] -= l[j * taps + i] * z[j];
      z[i] /= l[i * taps + i];
    }
  }
  for (const k of active) {
    const b = (k + size) % size;
    real[b] = 0;
    imag[b] = 0;
    for (let i = 0; i < taps; i++) {
      const phase = (2 * Math.PI * k * i) / size;
      const a = Math.cos(phase),
        d = Math.sin(phase);
      real[b] += x[i] * a + y[i] * d;
      imag[b] += y[i] * a - x[i] * d;
    }
  }
}
