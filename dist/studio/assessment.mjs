import { berUpper95 } from './hardware-planning.mjs';
import { evaluateSignal } from './signal-engine.mjs';

// For independent bit errors, P(no errors|p)=(1-p)^bits. This is only
// an indication of resolution, especially with coding or channel memory.
export function zeroErrorBound(bits) {
  if (!Number.isSafeInteger(bits) || bits < 1) throw Error('Expected a positive bit count.');
  return -Math.expm1(Math.log(0.05) / bits);
}

export function evaluateBackoff(config, requirements, report, inputs) {
  if (inputs?.path?.kind === 'capture') throw Error('Choose a simulated signal path to sweep PA back-off.');
  const tests = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 14, 16];
  const { evmPct, ber } = requirements;
  if (![evmPct, ber].some(Number.isFinite)) throw Error('Set an EVM or BER target under Compare SDRs.');
  if ((config.symbols + 2) * (config.fft + config.cp) * tests.length > 5_000_000)
    throw Error('Reduce the frame size for the 14-point back-off sweep.');
  const rows = tests.map((backoff, i) => {
    const { metrics } = evaluateSignal({ ...config, backoff }, inputs);
    const berUpper = berUpper95(metrics.errors, metrics.bits);
    const ok = (evmPct == null || metrics.evm <= evmPct) && (ber == null || berUpper <= ber);
    report?.(i + 1, tests.length);
    return { backoff, evm: metrics.evm, ber: metrics.ber, berUpper95: berUpper, errors: metrics.errors, bits: metrics.bits, ok };
  });
  return { rows, first: rows.find((row) => row.ok) ?? null };
}
