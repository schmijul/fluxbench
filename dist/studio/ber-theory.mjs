import { samplesPerSymbol } from './ofdm.mjs';
import { zeroErrorBound } from './assessment.mjs';

// Energy per modulation bit (coded-bit energy when FEC is used).
export const ebOffset = modulation => 10 * Math.log10(Math.log2(modulation));
// OFDM samples per modulation symbol = FFT length / active bins (pilots
// included). Exclude training and cyclic prefix overhead.
function offset(modulation, unit, samples) {
  if (!Number.isInteger(Math.log2(modulation)) || modulation < 2 ||
      !Number.isFinite(samples) || samples <= 0) throw new RangeError('Invalid modulation or symbol length');
  if (unit === 'snr') return 10 * Math.log10(samples);
  if (unit === 'esn0') return 0;
  if (unit === 'ebn0') return ebOffset(modulation);
  throw new RangeError('Expected snr, esn0 or ebn0');
}
export const displaySnr = (es, modulation, unit, samples=1) => es - offset(modulation, unit, samples);
export const internalSnr = (value, modulation, unit, samples=1) => value + offset(modulation, unit, samples);

// erfc for x>=0 (Numerical Recipes rational exponential approximation,
// absolute error < 1.2e-7). Coherent Gray BPSK/QPSK: Pb = erfc(sqrt(Eb/N0))/2.
export function awgnTheory(es, modulation) {
  const x = Math.sqrt(10 ** ((es - ebOffset(modulation)) / 10));
  const t = 1 / (1 + x / 2);
  return t * Math.exp(-x*x-1.26551223+t*(1.00002368+t*(.37409196+t*(.09678418+t*(-.18628806+t*(.27886807+t*(-1.13520398+t*(1.48851587+t*(-.82215223+t*.17087277))))))))) / 2;
}

export function theorySupported(data) {
  const c=data.config;
  return data.path?.kind === 'baseband' && c.channel==='awgn' &&
    [2,4].includes(c.modulation) && c.code==='none' &&
    !['doppler','timing','cfo','sfo','jitter','phaseNoise','iqGain','iqPhase','dc','dacBits','adcBits','backoff','clip','window'].some(key=>c[key]);
}

export function sweepRows(data, unit='esn0') {
  const theory = theorySupported(data);
  const samples = unit === 'snr' ? samplesPerSymbol(data.config) : 1;
  return data.sweep.map(row => {
    const actual = Number.isFinite(row.ber) && row.ber > 0 ? row.ber : null;
    const upper = row.errors===0 && Number.isSafeInteger(row.bits) && row.bits > 0 ? zeroErrorBound(row.bits) : null;
    let loss=null;
    // Estimated equivalent ideal AWGN Es/N0 at the observed positive BER.
    // Zero errors or noncomparable conditions do not establish this value.
    if (theory && data.config.estimator !== 'coherent' && actual !== null && actual < .5) {
      let lo=-100, hi=50;
      for(let i=0;i<80;i++){
        const mid=(lo+hi)/2;
        if(awgnTheory(mid,data.config.modulation)>actual) lo=mid;
        else hi=mid;
      }
      loss=row.snr-(lo+hi)/2;
    }
    const reference=theory ? awgnTheory(row.snr,data.config.modulation) : null;
    return {...row,displayDb:displaySnr(row.snr,data.config.modulation,unit,samples),
      ebN0Db:displaySnr(row.snr,data.config.modulation,'ebn0'), positive:actual,upper,
      theory:reference>0 ? reference : null,loss};
  });
}
