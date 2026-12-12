// Necessary limits only. Neither RF quality nor host throughput follows from a
// converter's maximum sample rate. Dual-channel clocks differ on the B210.
const ettus = 'https://files.ettus.com/manual/page_usrp_b200.html';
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
];
export const units = {
  frequencyMHz: 'Center · MHz',
  bandwidthMHz: 'Bandwidth · MHz',
  sampleRateMSps: 'Sample rate · MS/s',
  tx: 'TX channels',
  rx: 'RX channels',
  evmPct: 'EVM · %',
  ber: 'BER',
  budgetEUR: 'Price · €',
};
export const fields = Object.keys(units);
const present = (value) => value !== null && value !== undefined;
function validate(key, value) {
  if (
    !Number.isFinite(value) ||
    value < 0 ||
    (key === 'ber' && value > 1) ||
    (['tx', 'rx'].includes(key) && !Number.isInteger(value)) ||
    (['frequencyMHz', 'sampleRateMSps', 'bandwidthMHz'].includes(key) && !value)
  ) {
    throw new RangeError('Check ' + (units[key] || key) + '.');
  }
}
export function compare(requirements, devices = profiles) {
  if (!requirements || typeof requirements !== 'object' || Array.isArray(requirements))
    throw new TypeError('Expected requirements.');
  for (const key of Object.keys(requirements)) {
    if (!fields.includes(key)) throw new Error('Unsupported requirement ' + key);
    if (present(requirements[key])) validate(key, requirements[key]);
  }
  if (requirements.sampleRateMSps < requirements.bandwidthMHz && present(requirements.sampleRateMSps))
    throw new RangeError('Complex sample rate must cover the requested bandwidth.');
  return devices.map((device) => {
    const checks = [];
    for (const key of fields) {
      const required = requirements[key];
      if (!present(required)) continue;
      let actual = device[key === 'budgetEUR' ? 'priceEUR' : key],
        ok;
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
          present(device.dualRate) &&
          (requirements.tx > 1 || requirements.rx > 1)
        )
          actual = device.dualRate;
        if (present(actual)) {
          validate(key, actual);
          ok = ['evmPct', 'ber', 'budgetEUR'].includes(key) ? actual <= required : actual >= required;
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
    return { id: device.id, name: device.name, status, checks };
  });
}
