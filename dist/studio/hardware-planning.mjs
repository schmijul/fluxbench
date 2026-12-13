// Cost candidates are independent kits. Each kit needs one radio and one
// complete line per part group. Only the operator can declare interchangeable parts.
function cents(price) {
  if (price == null) return null;
  const n = Math.round(price * 100);
  if (!Number.isSafeInteger(n) || price < 0 || !Number.isFinite(price) || Math.abs(price - n / 100) > 1e-8)
    throw Error('Use non-negative euro prices with at most two decimal places.');
  return n;
}
export function billOfMaterials(device) {
  const groups = new Map(),
    parts = device.parts ?? [];
  if (!Array.isArray(parts) || parts.length > 64) throw Error('Use up to 64 part lines per radio.');
  for (const [i, p] of parts.entries()) {
    if (
      typeof p?.name !== 'string' ||
      !p.name.trim() ||
      p.name.length > 120 ||
      typeof (p.group ?? '') !== 'string' ||
      (p.group ?? '').length > 64 ||
      !Number.isSafeInteger(p.quantity) ||
      p.quantity < 1
    )
      throw Error('Each part needs a name and a positive whole quantity.');
    const key = p.group?.trim() || i;
    const cost = cents(p.unitEUR);
    const line = cost === null ? null : p.quantity * cost;
    if (line != null && !Number.isSafeInteger(line)) throw Error('Part cost is too large.');
    if (!groups.has(key) || (line != null && (groups.get(key).line == null || groups.get(key).line > line)))
      groups.set(key, {
        name: p.name,
        quantity: p.quantity,
        unitEUR: p.unitEUR ?? null,
        group: p.group?.trim() ?? '',
        line,
      });
  }
  const lines = [
    {
      name: device.name ?? 'Radio',
      quantity: 1,
      unitEUR: device.priceEUR ?? null,
      group: '',
      line: cents(device.priceEUR),
    },
    ...groups.values(),
  ];
  const total = lines.some((p) => p.line == null) ? null : lines.reduce((s, p) => s + p.line, 0);
  if (total != null && !Number.isSafeInteger(total)) throw Error('Kit cost is too large.');
  return {
    totalEUR: total === null ? null : total / 100,
    lines: lines.map(({ line, ...p }) => ({ ...p, totalEUR: line === null ? null : line / 100 })),
  };
}

export function lowestCost(results) {
  return (
    results
      .filter((r) => r.status === 'pass' && Number.isFinite(r.bom?.totalEUR))
      .sort((a, b) => a.bom.totalEUR - b.bom.totalEUR)[0] ?? null
  );
}

function csvCell(value) {
  if (typeof value === 'number') return String(value);
  let s = String(value ?? '').replace(/[\r\n\t]/g, ' ');
  if (/^\s*[=+@-]/.test(s)) s = "'" + s;
  return '"' + s.replaceAll('"', '""') + '"';
}
export function bomCSV(results) {
  const rows = [['Radio', 'Status', 'Group', 'Selected part', 'Quantity', 'Unit EUR', 'Line EUR', 'Kit EUR']];
  for (const r of results)
    for (const p of r.bom.lines)
      rows.push([r.name, r.status, p.group, p.name, p.quantity, p.unitEUR, p.totalEUR, r.bom.totalEUR]);
  return rows.map((row) => row.map(csvCell).join(',')).join('\r\n') + '\r\n';
}

// One-sided binomial bound by inversion of the Chernoff inequality. At zero
// errors it reduces to the exact 95% upper limit. Correlated errors violate
// the independent trials assumption.
export function berUpper95(errors, bits) {
  if (!Number.isSafeInteger(errors) || !Number.isSafeInteger(bits) || bits < 1 || errors < 0 || errors > bits)
    throw Error('Invalid observed error count.');
  if (errors === bits) return 1;
  if (!errors) return -Math.expm1(Math.log(0.05) / bits);
  const p = errors / bits;
  let lo = p,
    hi = 1;
  for (let i = 0; i < 60; i++) {
    const q = (lo + hi) / 2;
    if (q === lo || q === hi) break;
    const divergence = p * Math.log(p / q) + (1 - p) * Math.log((1 - p) / (1 - q));
    if (bits * divergence < Math.log(20)) lo = q;
    else hi = q;
  }
  return hi;
}
function nonnegative(value) {
  return Number.isFinite(value) && value >= 0;
}
function identified(s) {
  return typeof s === 'string' && s.trim() && s.length <= 500;
}

// Only level measurements are calibrated. EVM and BER retain their own uncertainties.
function levelRecord(e, rx) {
  const cal = e.calibration;
  if (cal == null && !e.frames.some((f) => f.power != null)) return null;
  if (
    !cal ||
    cal.serial !== e.serial ||
    !identified(cal.reference) ||
    !['sampleRate', 'frequencyHz', 'gainDb', 'backend'].every((k) => cal.receiver?.[k] === rx[k]) ||
    !Number.isSafeInteger(cal.count) ||
    cal.count < 3 ||
    !Number.isFinite(cal.offset_db) ||
    !Number.isFinite(cal.min_dbfs) ||
    !Number.isFinite(cal.max_dbfs) ||
    cal.max_dbfs <= cal.min_dbfs ||
    ![cal.reference_standard_db, cal.scatter_db, cal.worst_residual_db].every(nonnegative)
  )
    throw Error('Power calibration does not match the receiver or setup.');
  const expandedDb = 2 * Math.hypot(cal.reference_standard_db, cal.scatter_db * Math.sqrt(1 + 1 / cal.count));
  const levels = e.frames.map(({ power: p }) => {
    if (
      !p ||
      p.reference !== cal.reference ||
      !Number.isFinite(p.levelDbfs) ||
      p.levelDbfs < cal.min_dbfs ||
      p.levelDbfs > cal.max_dbfs ||
      p.coverageFactor !== 2 ||
      !Number.isFinite(p.inputDbm) ||
      Math.abs(p.inputDbm - (p.levelDbfs + cal.offset_db)) > 1e-8 ||
      !nonnegative(p.expandedDb) ||
      Math.abs(p.expandedDb - expandedDb) > 1e-8
    )
      throw Error('Power reading outside calibration or inconsistent with the reference.');
    return p.inputDbm;
  });
  return { minDbm: Math.min(...levels), maxDbm: Math.max(...levels), expandedDb, reference: cal.reference };
}

// Recompute from the individual observations on every import and comparison.
// A sample hash identifies bytes. It does not attest the origin of the file.
export function summarizeEvidence(e, radioId, req = {}) {
  const rx = e?.receiver;
  if (
    e?.kind !== 'fluxbench.rx.v1' ||
    !identified(e.radioId) ||
    e.radioId !== radioId ||
    !identified(e.serial) ||
    !identified(e.setup) ||
    !identified(e.recordedAt) ||
    !Number.isFinite(Date.parse(e.recordedAt)) ||
    !identified(rx?.backend) ||
    !Number.isFinite(rx.gainDb) ||
    !(rx.sampleRate > 0) ||
    !Number.isFinite(rx.sampleRate) ||
    !(rx.frequencyHz > 0) ||
    !Number.isFinite(rx.frequencyHz) ||
    !nonnegative(e.evmStandardPct) ||
    !Array.isArray(e.frames) ||
    e.frames.length < 2 ||
    e.frames.length > 64
  )
    throw Error('Expected an RX profile for this radio with 2–64 observations and setup metadata.');
  const waveform = e.waveform;
  if (
    !waveform ||
    waveform.sampleRate !== rx.sampleRate ||
    ![2, 4, 16, 64, 256, 1024].includes(waveform.modulation) ||
    ![64, 128, 256, 512, 1024, 2048, 4096].includes(waveform.fft) ||
    !Number.isSafeInteger(waveform.symbols) ||
    waveform.symbols < 1 ||
    waveform.symbols * waveform.fft > 4_200_000 ||
    !Number.isFinite(waveform.guard) ||
    waveform.guard < 0 ||
    waveform.guard > 0.4
  )
    throw Error('RX profile requires the matching seeded OFDM waveform.');
  const hashes = new Set();
  let bits = 0,
    errors = 0,
    mean = 0,
    m2 = 0,
    reference = 0;
  for (const [i, f] of e.frames.entries()) {
    if (
      !nonnegative(f?.evmPct) ||
      !nonnegative(f.referenceEvmPct) ||
      !Number.isSafeInteger(f.bits) ||
      f.bits < 1 ||
      f.bits !== e.frames[0].bits ||
      f.bits > waveform.symbols * waveform.fft * Math.log2(waveform.modulation) ||
      !Number.isSafeInteger(f.errors) ||
      f.errors < 0 ||
      f.errors > f.bits ||
      typeof f.sha256 !== 'string' ||
      !/^[a-f0-9]{64}$/.test(f.sha256)
    )
      throw Error('Invalid RX observation.');
    if (hashes.has(f.sha256)) throw Error('Repeated capture hash. Use a fresh recording per observation.');
    hashes.add(f.sha256);
    bits += f.bits;
    errors += f.errors;
    const d = f.evmPct - mean;
    mean += d / (i + 1);
    m2 += d * (f.evmPct - mean);
    reference += (f.referenceEvmPct - reference) / (i + 1);
  }
  const power = levelRecord(e, rx);
  const synthetic = /synthetic|simulat|fixture|virtual|mock/i.test(rx.backend);
  const origin =
    synthetic || e.origin === 'simulated'
      ? 'Simulated'
      : e.origin === 'measured'
        ? 'Measured'
        : 'Missing evidence';
  const n = e.frames.length;
  const expanded = 2 * Math.hypot(e.evmStandardPct, Math.sqrt(m2 / (n * (n - 1))));
  if (!Number.isFinite(expanded + mean)) throw Error('Invalid EVM uncertainty.');
  const edge = Math.min(waveform.fft / 2 - 1, Math.floor(waveform.fft * (0.5 - waveform.guard)));
  const occupiedMHz = +(((rx.sampleRate / 1e6) * (2 * edge + 1)) / waveform.fft).toPrecision(8);
  const compatible =
    (req.frequencyMHz == null || rx.frequencyHz / 1e6 === req.frequencyMHz) &&
    (req.sampleRateMSps == null || rx.sampleRate / 1e6 === req.sampleRateMSps) &&
    (req.bandwidthMHz == null || req.bandwidthMHz === occupiedMHz) &&
    !(req.rx > 1 || req.tx > 1 || req.rx === 0);
  return {
    compatible,
    origin,
    power,
    powerSource: power && origin === 'Measured' ? 'Calibrated' : origin,
    occupiedMHz,
    mean,
    reference,
    expanded,
    bits,
    errors,
    evmPct: mean + expanded,
    ber: berUpper95(errors, bits),
  };
}

export function hostPayload(req) {
  if (req.sampleBytes == null) return null;
  if (
    ![2, 4, 8].includes(req.sampleBytes) ||
    !Number.isFinite(req.sampleRateMSps) ||
    !(req.sampleRateMSps > 0) ||
    !Number.isSafeInteger(req.tx) ||
    !Number.isSafeInteger(req.rx) ||
    req.tx < 0 ||
    req.rx < 0 ||
    !(req.tx + req.rx > 0)
  )
    throw Error('Set complex sample format, rate and both channel counts for the host check.');
  const payload = (req.tx + req.rx) * req.sampleRateMSps * req.sampleBytes;
  if (!Number.isFinite(payload)) throw Error('Host payload is too large.');
  return payload;
}
