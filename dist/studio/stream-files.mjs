// Normalized, interleaved I,Q. A unit complex sinusoid is 0 dBFS.
// Binary recordings are read in bounded slices so large captures stay on disk.
const bytes = (s) => new TextEncoder().encode(s);
const extensions = { sc16: 'sc16', ci16: 'sc16', cf32: 'cf32', csv: 'csv', npy: 'npy' };
function check(samples) {
  if (!samples.length || samples.length % 2) throw Error('Expected complete I/Q pairs.');
  for (const x of samples) if (!Number.isFinite(x)) throw Error('Non-finite sample in recording.');
  return samples;
}
async function numpy(file) {
  const b = await file.slice(0, 65548).arrayBuffer(),
    d = new DataView(b);
  if (b.byteLength < 10 || d.getUint8(0) !== 147 || new TextDecoder().decode(b.slice(1, 6)) !== 'NUMPY')
    throw Error('Invalid NumPy file.');
  const v = d.getUint8(6),
    start = v === 1 ? 10 : 12,
    length = v === 1 ? d.getUint16(8, true) : d.getUint32(8, true);
  if (v < 1 || v > 3 || length > 65536 || b.byteLength < start + length)
    throw Error('Unsupported NumPy header.');
  const header = new TextDecoder().decode(b.slice(start, start + length));
  const type = header.match(/['"]descr['"]\s*:\s*['"]<([cfi]\d+)['"]/);
  const shape = header.match(/['"]shape['"]\s*:\s*\(\s*(\d+)\s*,\s*(2)?\s*,?\s*\)/);
  if (
    !shape ||
    !type ||
    !/['"]fortran_order['"]\s*:\s*False/.test(header) ||
    !(shape[2] ? ['f4', 'i2'].includes(type[1]) : type[1] === 'c8')
  ) {
    throw Error('Use C-order little-endian complex64 (N,) or float32 / int16 (N,2).');
  }
  return { format: type[1] === 'i2' ? 'sc16' : 'cf32', count: Number(shape[1]), offset: start + length };
}

async function* csvBlocks(file, size) {
  const decode = new TextDecoder();
  let remainder = '',
    line = 0,
    n = 0,
    block = new Float32Array(2 * size);
  for (let offset = 0; offset < file.size; offset += 65536) {
    const final = offset + 65536 >= file.size;
    const text = decode.decode(await file.slice(offset, offset + 65536).arrayBuffer(), { stream: !final });
    const rows = (remainder + text).split(/\r?\n/);
    remainder = final ? '' : rows.pop();
    if (remainder.length > 4096) throw Error('CSV rows must contain just I,Q.');
    for (const row of rows) {
      line++;
      if (!row.trim() || (line === 1 && /^\s*i\s*,\s*q\s*$/i.test(row))) continue;
      const fields = row.split(',');
      if (fields.length !== 2 || fields.some((x) => !x.trim()))
        throw Error('Expected I,Q on CSV row ' + line + '.');
      block[n++] = Number(fields[0]);
      block[n++] = Number(fields[1]);
      if (n === block.length) {
        yield check(block);
        block = new Float32Array(2 * size);
        n = 0;
      }
    }
  }
  if (n) yield check(block.slice(0, n));
}

export async function openCapture(files) {
  const list = Array.from(files);
  const meta = list.find((x) => x.name.endsWith('.sigmf-meta'));
  const file = list.find((x) => x !== meta);
  if (!file || list.length !== (meta ? 2 : 1))
    throw Error('Select one recording, or both files of a SigMF pair.');
  let format = extensions[file.name.split('.').pop().toLowerCase()];
  let sampleRate = null,
    offset = 0,
    count = null, sigmfMetadata = null;
  if (meta || file.name.endsWith('.sigmf-data')) {
    if (!meta || meta.size > 4e6 || file.name !== meta.name.replace(/-meta$/, '-data'))
      throw Error('Select matching .sigmf-data and .sigmf-meta files together.');
    sigmfMetadata = JSON.parse(await meta.text());
    const { global: g } = sigmfMetadata;
    if (!g || (g['core:num_channels'] ?? 1) !== 1 || g['core:offset'] || g['core:trailing_bytes'])
      throw Error('Use a single-channel SigMF capture without offsets or padding.');
    format = { ci16_le: 'sc16', cf32_le: 'cf32' }[g['core:datatype']];
    if (!format) throw Error('Use ci16_le or cf32_le SigMF.');
    sampleRate = g['core:sample_rate'] ?? null;
    if (sampleRate !== null && (!Number.isFinite(sampleRate) || sampleRate <= 0))
      throw Error('Invalid SigMF sample rate.');
  }
  if (format === 'npy') ({ format, offset, count } = await numpy(file));
  if (!['csv', 'sc16', 'cf32'].includes(format))
    throw Error('Choose .sc16, .cf32, .npy, .csv or a SigMF pair.');
  if (format === 'csv')
    return { name: file.name, sampleRate, count, blocks: csvBlocks.bind(null, file, 4096) };
  const stride = format === 'sc16' ? 4 : 8;
  const length = (file.size - offset) / stride;
  if (!Number.isInteger(length) || !length || (count !== null && count !== length))
    throw Error('Recording size does not match the I/Q format.');
  if (sigmfMetadata) {
    for (const section of ['captures','annotations']) {
      const entries = sigmfMetadata[section] ?? [];
      if (!Array.isArray(entries)) throw Error('Invalid SigMF segment array.');
      for (const entry of entries) {
        const start = entry?.['core:sample_start'], span = entry?.['core:sample_count'] ?? 0;
        if (!Number.isSafeInteger(start) || start < 0 || start >= length
            || !Number.isSafeInteger(span) || span < 0 || start + span > length || entry['core:header_bytes'])
          throw Error('Unsupported SigMF segment coordinates or headers.');
      }
    }
  }
  return {
    name: file.name,
    sampleRate,
    count: length,
    ...(sigmfMetadata ? {sigmfMetadata, originalSigmf: {data: file, meta}} : {}),
    async *blocks() {
      for (let n = 0; n < length; n += 4096) {
        const size = Math.min(length - n, 4096);
        const view = new DataView(
          await file.slice(offset + n * stride, offset + (n + size) * stride).arrayBuffer(),
        );
        const a = new Float32Array(size * 2);
        for (let i = 0; i < a.length; i++)
          a[i] = stride === 4 ? view.getInt16(i * 2, true) / 32768 : view.getFloat32(i * 4, true);
        yield check(a);
      }
    },
  };
}

export async function readCapture(files, maxPairs = 4200000) {
  const src = await openCapture(files);
  if (src.count > maxPairs)
    throw Error('Recording exceeds ' + maxPairs + ' pairs. Use I/Q explorer to stream it.');
  const blocks = [];
  let n = 0;
  for await (const block of src.blocks()) {
    n += block.length;
    if (n > maxPairs * 2)
      throw Error('Recording exceeds ' + maxPairs + ' pairs. Use I/Q explorer to stream it.');
    blocks.push(block);
  }
  const samples = new Float32Array(n);
  let k = 0;
  for (const block of blocks) {
    samples.set(block, k);
    k += block.length;
  }
  return { samples: check(samples), sampleRate: src.sampleRate, name: src.name,
    ...(src.sigmfMetadata ? {sigmfMetadata: src.sigmfMetadata, originalSigmf: src.originalSigmf} : {}) };
}
export function encodeCapture(samples, format = 'cf32', sampleRate) {
  check(samples);
  if (format === 'sigmf-meta') {
    if (!Number.isFinite(sampleRate) || sampleRate <= 0) throw Error('Sample rate required.');
    return bytes(
      JSON.stringify(
        {
          global: { 'core:datatype': 'cf32_le', 'core:sample_rate': sampleRate, 'core:version': '1.2.0' },
          captures: [{ 'core:sample_start': 0 }],
          annotations: [],
        },
        null,
        2,
      ),
    );
  }
  if (format === 'csv') {
    let s = 'I,Q\n';
    for (let i = 0; i < samples.length; i += 2) s += samples[i] + ',' + samples[i + 1] + '\n';
    return bytes(s);
  }
  if (!['sc16', 'cf32', 'sigmf-data'].includes(format)) throw Error('Unsupported recording format.');
  const view = new DataView(new ArrayBuffer(samples.length * (format === 'sc16' ? 2 : 4)));
  for (let i = 0; i < samples.length; i++) {
    if (format === 'sc16') {
      const value = Math.round(samples[i] * 32768);
      if (value < -32768 || value > 32767) throw Error('SC16 would clip. Reduce gain or export CF32.');
      view.setInt16(i * 2, value, true);
    } else view.setFloat32(i * 4, samples[i], true);
  }
  return new Uint8Array(view.buffer);
}
