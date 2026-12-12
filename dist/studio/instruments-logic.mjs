// One row per change or per sample. The final row sets the record length.
export const pins = { uart: ['RX'], spi: ['CS', 'CLK', 'MOSI', 'MISO'], i2c: ['SCL', 'SDA'] };
const hex = (value) => '0x' + value.toString(16).toUpperCase().padStart(2, '0');
export const maxTraceBytes = 128 * 1024;
export function parseTrace(text, protocol) {
  if (!Object.hasOwn(pins, protocol)) throw Error('Choose a supported logic protocol.');
  const names = pins[protocol],
    samples = [],
    levels = [];
  if (typeof text !== 'string' || text.length > maxTraceBytes) throw Error('Use up to 128 KiB of logic CSV.');
  const rows = text.trim().split(/\r?\n/);
  const columns = rows
    .shift()
    .toUpperCase()
    .split(',')
    .map((x) => x.trim());
  const indices = ['SAMPLE', ...names].map((x) => columns.indexOf(x));
  if (indices.includes(-1) || new Set(columns).size !== columns.length)
    throw Error('Use columns sample,' + names.join(',') + '.');
  for (let i = 0; i < rows.length; i++) {
    if (!rows[i].trim()) continue;
    const fields = rows[i]
      .trim()
      .split(',')
      .map((x) => x.trim());
    const [index, ...bits] = indices.map((j) => fields[j]);
    const t = Number(index);
    if (
      !/^\d+$/.test(index) ||
      t > 1e10 ||
      (samples.length ? t <= samples.at(-1) : t !== 0) ||
      !bits.every((x) => x === '0' || x === '1')
    )
      throw Error('Row ' + (i + 2) + ' needs an increasing sample index from 0 and binary levels.');
    samples.push(t);
    levels.push(bits.map(Number));
  }
  if (samples.length < 2) throw Error('Include an initial and a final sample.');
  return { samples, levels, names, count: samples.at(-1) + 1 };
}
// Re-emit only the validated pin columns, never arbitrary spreadsheet data.
export function traceCsv({ samples, levels, names }) {
  return (
    ['sample,' + names.join(','), ...samples.map((sample, i) => sample + ',' + levels[i].join(','))].join(
      '\n',
    ) + '\n'
  );
}
export function traceIndex(samples, t) {
  let left = 0,
    right = samples.length;
  while (left + 1 < right) {
    const mid = (left + right) >> 1;
    if (samples[mid] <= t) left = mid;
    else right = mid;
  }
  return left;
}
function validate({ protocol, baud, clock, mode, parity, bits }) {
  if (!Object.hasOwn(pins, protocol)) throw Error('Choose a supported logic protocol.');
  if (protocol === 'spi' && ![0, 1, 2, 3].includes(mode)) throw Error('Choose SPI mode 0 through 3.');
  if (protocol === 'uart') {
    if (!Number.isInteger(bits) || bits < 5 || bits > 9 || !['none', 'odd', 'even'].includes(parity))
      throw Error('Choose 5–9 data bits and a valid parity.');
    const dt = clock / baud;
    if (!Number.isFinite(clock) || clock <= 0 || !Number.isFinite(baud) || dt < 4 || dt > 1e8)
      throw Error('Use 4 to 100,000,000 samples per UART bit.');
  }
}
export function logicExample(config) {
  validate(config);
  const { protocol, baud, clock, mode, parity, bits } = config;
  const rows = ['sample,' + pins[protocol].join(',')];
  let n = 0,
    previous = '';
  function hold(t, ...values) {
    const state = values.join(',');
    if (state !== previous) rows.push(Math.round(n) + ',' + state);
    previous = state;
    n += t;
  }
  if (protocol === 'uart') {
    const dt = clock / baud;
    hold(2 * dt, 1);
    for (const byte of [0x46, 0x42, 0x21]) {
      hold(dt, 0);
      let xor = 0;
      for (let i = 0; i < bits; i++) {
        const bit = (byte >> i) & 1;
        hold(dt, bit);
        xor ^= bit;
      }
      if (parity !== 'none') hold(dt, xor ^ Number(parity === 'odd'));
      hold(dt, 1);
    }
    hold(2 * dt, 1);
  } else if (protocol === 'spi') {
    const idle = mode >> 1;
    hold(8, 1, idle, 0, 0);
    if (mode & 1) hold(4, 0, idle, 0, 0);
    for (const [a, b] of [
      [0x9f, 0],
      [0, 0xef],
      [0, 0x18],
    ]) {
      for (let i = 7; i >= 0; i--) {
        const pair = [(a >> i) & 1, (b >> i) & 1];
        // Drive data on the non-sampling edge. With CPHA 1, the leading
        // edge drives and the trailing edge samples the same bit.
        const first = mode & 1 ? 1 - idle : idle;
        hold(4, 0, first, ...pair);
        hold(4, 0, 1 - first, ...pair);
      }
    }
    if (!(mode & 1)) hold(4, 0, idle, 0, 0);
    hold(8, 1, idle, 0, 0);
  } else {
    hold(8, 1, 1);
    hold(4, 1, 0);
    for (const byte of [0xa0, 0x16, 0x38]) {
      for (let i = 7; i >= -1; i--) {
        const bit = i < 0 ? 0 : (byte >> i) & 1;
        hold(4, 0, bit);
        hold(4, 1, bit);
      }
    }
    hold(4, 0, 0);
    hold(4, 1, 0);
    hold(8, 1, 1);
  }
  rows.push(Math.round(n) - 1 + ',' + previous);
  return rows.join('\n');
}
function uart({ samples, levels, count }, { clock, baud, bits, parity }) {
  const dt = clock / baud;
  const events = [];
  const read = (t) => levels[traceIndex(samples, Math.floor(t))][0];
  let after = 0;
  for (let i = 1; i < samples.length; i++) {
    const start = samples[i];
    if (start < after || levels[i][0] || !levels[i - 1][0]) continue;
    const stop = bits + 1 + Number(parity !== 'none');
    const end = start + (stop + 0.5) * dt;
    if (end >= count) {
      events.push({ start, end: count, label: 'Incomplete frame', error: true });
      break;
    }
    if (read(start + dt * 0.5)) continue;
    let byte = 0,
      xor = 0;
    for (let b = 0; b < bits; b++) {
      const bit = read(start + (b + 1.5) * dt);
      byte |= bit << b;
      xor ^= bit;
    }
    const badParity =
      parity !== 'none' && read(start + (stop - 0.5) * dt) !== (xor ^ Number(parity === 'odd'));
    const badStop = !read(end);
    const ascii = byte > 32 && byte < 127 ? String.fromCharCode(byte) : '';
    const label = [hex(byte), ascii, badParity ? 'Parity error' : '', badStop ? 'Stop error' : '']
      .filter(Boolean)
      .join(' ');
    events.push({
      start,
      end: Math.min(count, Math.round(start + (stop + 1) * dt)),
      label,
      error: badParity || badStop,
    });
    after = end;
  }
  return events;
}
function spi({ samples, levels, count }, { mode }) {
  const events = [];
  let start = 0,
    bits = 0,
    tx = 0,
    rx = 0;
  const samplingLevel = [1, 0, 0, 1][mode];
  function partial(end) {
    if (bits) events.push({ start, end, label: 'Incomplete SPI byte', error: true });
    bits = tx = rx = 0;
  }
  for (let i = 1; i < samples.length; i++) {
    const [cs, clk, out, input] = levels[i];
    if (cs) {
      partial(samples[i]);
      continue;
    }
    if (clk === levels[i - 1][1] || clk !== samplingLevel) continue;
    if (!bits) start = samples[i];
    tx = (tx << 1) | out;
    rx = (rx << 1) | input;
    if (++bits === 8) {
      events.push({ start, end: samples[i] + 1, label: 'MOSI ' + hex(tx) + ' · MISO ' + hex(rx) });
      bits = tx = rx = 0;
    }
  }
  partial(count);
  return events;
}
function i2c({ samples, levels, count }) {
  const events = [];
  let active = false,
    address = false,
    start = 0,
    bits = 0,
    byte = 0;
  function partial(end, condition) {
    // The clock rises once for STOP or repeated START setup.
    if (bits > Number(condition)) events.push({ start, end, label: 'Incomplete I²C byte', error: true });
    bits = byte = 0;
  }
  for (let i = 1; i < samples.length; i++) {
    const [clk, data] = levels[i],
      [prevClk, prevData] = levels[i - 1],
      t = samples[i];
    if (clk && prevClk && data !== prevData) {
      if (data && !active) continue;
      partial(t, true);
      const label = data ? 'Stop' : active ? 'Repeated start' : 'Start';
      events.push({ start: t, end: t + 1, label });
      active = address = !data;
    } else if (active && clk && !prevClk) {
      if (!bits) start = t;
      if (++bits <= 8) {
        byte = (byte << 1) | data;
        continue;
      }
      const name = address
        ? 'Address ' + hex(byte >> 1) + (byte & 1 ? ' read' : ' write')
        : 'Data ' + hex(byte);
      events.push({ start, end: t + 1, label: name + (data ? ' · NACK' : ' · ACK') });
      address = false;
      bits = byte = 0;
    }
  }
  if (active) {
    partial(count, false);
    events.push({ start: count - 1, end: count, label: 'Missing stop', error: true });
  }
  return events;
}
export function decode(trace, config) {
  validate(config);
  if (trace.names.join() !== pins[config.protocol].join()) throw Error('Trace pins do not match bus.');
  return { uart, spi, i2c }[config.protocol](trace, config);
}
export function eventsCsv(events, clock) {
  return (
    [
      'start_sample,end_exclusive,start_s,event',
      ...events.map((e) =>
        [e.start, e.end, e.start / clock, '"' + e.label.replaceAll('"', '""') + '"'].join(','),
      ),
    ].join('\n') + '\n'
  );
}
