import { billOfMaterials, hostPayload, summarizeEvidence } from './hardware-planning.mjs';
// Necessary limits only. Neither RF quality nor host throughput follows from a
// converter's maximum sample rate. Dual-channel clocks differ on the B210.
const ettus = 'https://files.ettus.com/manual/page_usrp_b200.html';
const libreListing =
  'https://www.sdrstore.eu/software-defined-radio/instruments/usrp/libresdr-b210-mini-b220-mini-2r2t-xc7a200tad9361-or-xc7a100tad9363-sdr-uhd-pluto-oai-compatible/?variation_id=751&currency=EUR&sl=en';
export const profiles = [
  ...['B200mini', 'B206mini-i', 'B210'].map((model) => ({
    id: model,
    name: 'USRP ' + model,
    source: ettus,
    minMHz: 70,
    maxMHz: 6000,
    bandwidthMHz: 56,
    sampleRateMSps: 61.44,
    tx: model === 'B210' ? 2 : 1,
    rx: model === 'B210' ? 2 : 1,
    ...(model === 'B210' ? { dualRate: 30.72 } : {}),
  })),
  {
    id: 'pluto',
    name: 'ADALM-Pluto',
    source:
      'https://www.analog.com/en/resources/evaluation-hardware-and-software/evaluation-boards-kits/adalm-pluto.html',
    minMHz: 325,
    maxMHz: 3800,
    bandwidthMHz: 20,
    sampleRateMSps: 61.44,
    tx: 1,
    rx: 1,
  },
  {
    id: 'libresdr-b210-mini',
    name: 'LibreSDR B210 Mini · AD9363',
    source: libreListing,
    sourceLabel: 'Vendor listing',
    notes: 'XC7A100T. Confirm the tuning range, bandwidth and sample rates for the supplied firmware.',
    tx: 2,
    rx: 2,
  },
  {
    id: 'libresdr-b220-mini',
    name: 'LibreSDR B220 Mini · AD9361',
    source: libreListing,
    sourceLabel: 'Vendor listing',
    notes: 'XC7A200T. Confirm UHD and the FPGA image with the supplier. Dual-channel sample rate is unverified.',
    minMHz: 70,
    maxMHz: 6000,
    sampleRateMSps: 61.44,
    dualRate: null,
    tx: 2,
    rx: 2,
  },
];
export const units = {
  frequencyMHz: 'Center · MHz',
  bandwidthMHz: 'Bandwidth · MHz',
  sampleRateMSps: 'Sample rate · MS/s',
  tx: 'TX channels',
  rx: 'RX channels',
  noiseFigureDb: 'Noise figure · dB',
  dynamicRangeDb: 'Dynamic range · dB',
  evmPct: 'EVM · %',
  ber: 'BER',
  budgetEUR: 'Kit budget · €',
};
export const fields = Object.keys(units);
Object.assign(units, {
  hostMBps: 'Payload · MB/s',
  clockMHz: 'Clock · MHz',
  clockRatio: 'Clock / rate',
  sampleBytes: 'Bytes per IQ pair',
});
const present = (value) => value !== null && value !== undefined;
function validate(key, value) {
  if (
    !Number.isFinite(value) ||
    value < 0 ||
    (key === 'ber' && value > 1) ||
    (['tx', 'rx'].includes(key) && !Number.isSafeInteger(value)) ||
    (['frequencyMHz', 'sampleRateMSps', 'bandwidthMHz'].includes(key) && !value)
  ) {
    throw new RangeError('Check ' + (units[key] || key) + '.');
  }
}
export function compare(requirements, devices = profiles) {
  if (!requirements || typeof requirements !== 'object' || Array.isArray(requirements))
    throw new TypeError('Expected requirements.');
  for (const key of Object.keys(requirements)) {
    if (key !== 'sampleBytes' && !fields.includes(key)) throw new Error('Unsupported requirement ' + key);
    if (present(requirements[key])) validate(key, requirements[key]);
  }
  if (requirements.sampleRateMSps < requirements.bandwidthMHz && present(requirements.sampleRateMSps))
    throw new RangeError('Complex sample rate must cover the requested bandwidth.');
  if (requirements.rx === 0 && requirements.tx === 0)
    throw new RangeError('Choose at least one active channel.');
  const host = hostPayload(requirements);
  return devices.map((device) => {
    const checks = [];
    const bom = billOfMaterials(device);
    const evidence =
      device.evidence == null ? null : summarizeEvidence(device.evidence, device.id, requirements);
    if (present(device.minMHz) && present(device.maxMHz) && device.minMHz > device.maxMHz)
      throw Error('Minimum frequency exceeds maximum.');
    if (host != null) {
      const actual = device.hostMBps ?? null;
      if (actual != null) validate('hostMBps', actual);
      checks.push({
        key: 'hostMBps',
        required: host,
        actual,
        status: actual == null ? 'unknown' : actual >= host ? 'pass' : 'fail',
      });
    }
    if (device.clockMHz != null && requirements.sampleRateMSps != null) {
      validate('clockMHz', device.clockMHz);
      const ratio = device.clockMHz / requirements.sampleRateMSps;
      if (!(ratio > 0) || !Number.isFinite(ratio)) throw Error('Clock must be positive.');
      const valid = Math.round(ratio) >= 1 && Math.abs(ratio - Math.round(ratio)) < 1e-9;
      checks.push({
        key: 'clockRatio',
        required: 'Integer ≥ 1',
        actual: ratio,
        status: valid ? 'pass' : 'fail',
      });
    }
    for (const key of fields) {
      const required = requirements[key];
      if (!present(required)) continue;
      let actual = key === 'budgetEUR' ? bom.totalEUR : device[key],
        ok;
      if (evidence && ['evmPct', 'ber'].includes(key)) actual = evidence.compatible ? evidence[key] : null;
      if (key === 'frequencyMHz') {
        actual = null;
        if (present(device.minMHz) && present(device.maxMHz)) {
          validate('minMHz', device.minMHz);
          validate('maxMHz', device.maxMHz);
          actual = [device.minMHz, device.maxMHz];
          ok = required >= actual[0] && required <= actual[1];
        }
      } else {
        if (
          key === 'sampleRateMSps' &&
          Object.hasOwn(device, 'dualRate') &&
          (requirements.tx > 1 || requirements.rx > 1)
        )
          actual = device.dualRate ?? (required > device.sampleRateMSps ? device.sampleRateMSps : null);
        if (present(actual)) {
          validate(key, actual);
          ok = ['evmPct', 'ber', 'budgetEUR', 'noiseFigureDb'].includes(key)
            ? actual <= required
            : actual >= required;
        }
      }
      checks.push({
        key,
        required,
        actual: actual ?? null,
        status: ok === undefined ? 'unknown' : ok ? 'pass' : 'fail',
      });
    }
    const status = checks.some((c) => c.status === 'fail')
      ? 'fail'
      : !checks.length || checks.some((c) => c.status === 'unknown')
        ? 'unknown'
        : 'pass';
    const origin = evidence?.compatible ? evidence.origin : 'Missing evidence';
    for (const check of checks) {
      if (check.status === 'unknown') check.source = 'Missing evidence';
      else if (['evmPct', 'ber'].includes(check.key)) check.source = origin;
      else if (check.key === 'budgetEUR') check.source = 'Quote';
      else if (check.key === 'clockRatio') check.source = 'Calculated';
      else {
        const stock = profiles.find(
          (p) => p.id === device.id && p[check.key === 'frequencyMHz' ? 'minMHz' : check.key] != null,
        );
        check.source = stock ? stock.sourceLabel ?? 'Published limit' : 'User input';
      }
    }
    return {
      id: device.id,
      name: device.name,
      status,
      origin,
      checks,
      bom,
      ...(evidence ? { evidence } : {}),
    };
  });
}
