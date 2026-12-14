// 3GPP TS 38.212 §§5.1, 5.2.2, 5.3.2 and 5.4.2, full circular buffer,
// one layer, one codeword. Bit zero is always the most significant bit.
import { bg1, bg2 } from './radio-nr-tables.mjs';
import { integer } from './radio-dsp.mjs';

// TS 38.214 §5.1.3.1 MCS table 1 and §5.1.3.2 quantized TBS values.
const rates = [
  120, 157, 193, 251, 308, 379, 449, 526, 602, 679, 340, 378, 434, 490, 553, 616, 658, 438, 466, 517, 567,
  616, 666, 719, 772, 822, 873, 910, 948,
];
const smallSizes = [
  24, 32, 40, 48, 56, 64, 72, 80, 88, 96, 104, 112, 120, 128, 136, 144, 152, 160, 168, 176, 184, 192, 208,
  224, 240, 256, 272, 288, 304, 320, 336, 352, 368, 384, 408, 432, 456, 480, 504, 528, 552, 576, 608, 640,
  672, 704, 736, 768, 808, 848, 888, 928, 984, 1032, 1064, 1128, 1160, 1192, 1224, 1256, 1288, 1320, 1352,
  1416, 1480, 1544, 1608, 1672, 1736, 1800, 1864, 1928, 2024, 2088, 2152, 2216, 2280, 2408, 2472, 2536, 2600,
  2664, 2728, 2792, 2856, 2976, 3104, 3240, 3368, 3496, 3624, 3752, 3824,
];
function transportSize(info, rate) {
  if (info <= 3824) {
    const delta = 2 ** Math.max(3, Math.floor(Math.log2(info)) - 6);
    return smallSizes.find((x) => x >= Math.floor(info / delta) * delta);
  }
  const delta = 2 ** (Math.floor(Math.log2(info - 24)) - 5);
  const a = Math.max(3840, Math.round((info - 24) / delta) * delta) + 24;
  const unit = 8 * Math.ceil(a / (rate <= 0.25 ? 3816 : 8424));
  return Math.ceil(a / unit) * unit - 24;
}
const lifts = [2, 3, 5, 7, 9, 11, 13, 15]
  .flatMap((base, i) => {
    const choices = [];
    for (let z = base; z <= 384; z *= 2) choices.push({ z, i });
    return choices;
  })
  .sort((a, b) => a.z - b.z);

export function transport(mcs, elements, rv) {
  integer(mcs, 0, 28, 'MCS');
  integer(rv, 0, 3, 'Redundancy version');
  const rate = rates[mcs] / 1024,
    qm = mcs < 10 ? 2 : mcs < 17 ? 4 : 6;
  const A = transportSize(elements * qm * rate, rate);
  const bg = A <= 292 || (A <= 3824 && rate <= 0.67) || rate <= 0.25 ? 2 : 1;
  const B = A + (A <= 3824 ? 16 : 24);
  const limit = bg === 1 ? 8448 : 3840;
  const C = B <= limit ? 1 : Math.ceil(B / (limit - 24));
  const useful = B / C + (C > 1 ? 24 : 0);
  const kb = bg === 1 ? 22 : B > 640 ? 10 : B > 560 ? 9 : B > 192 ? 8 : 6;
  const { z, i } = lifts.find(({ z }) => kb * z >= useful);
  const K = (bg === 1 ? 22 : 10) * z;
  const rows = (bg === 1 ? bg1 : bg2).map((row) => row.map((col) => [col[0] * z, col[1 + i] % z]));
  const start = (bg === 1 ? [0, 17, 33, 56] : [0, 13, 25, 43])[rv] * z;
  const N = K + rows.length * z;
  const mapping = Array.from({ length: C }, (_, r) => {
    const cols = Math.floor(elements / C) + Number(r >= C - (elements % C));
    const map = new Uint32Array(cols * qm);
    let at = start + 2 * z;
    for (let b = 0; b < qm; b++)
      for (let j = 0; j < cols; j++) {
        if (at === N) at = 2 * z;
        if (at >= useful && at < K) at = K;
        map[b + j * qm] = at++;
      }
    return map;
  });
  return { A, B, C, K, N, z, useful, qm, bg, rate, rows, mapping, G: elements * qm };
}

const crcPolys = { 16: [16, 0x1021], '24A': [24, 0x864cfb], '24B': [24, 0x800063] };
function checksum(data, type) {
  const [width, poly] = crcPolys[type],
    mask = (1 << width) - 1;
  let rem = 0;
  for (const bit of data) rem = ((rem << 1) & mask) ^ ((rem >>> (width - 1)) ^ bit ? poly : 0);
  return rem;
}
function append(data, type) {
  const width = crcPolys[type][0],
    check = checksum(data, type);
  const result = new Uint8Array(data.length + width);
  result.set(data);
  for (let i = 0; i < width; i++) result[data.length + i] = (check >>> (width - 1 - i)) & 1;
  return result;
}

// Sum the first four check equations: equal shifts cancel pairwise except
// for one shifted copy of parity column 0. The remaining columns form a
// triangular system. Filler bits are zero during encoding and skipped later.
function encodeBlock(data, { K, N, z, rows, bg }) {
  const word = new Uint8Array(N);
  word.set(data);
  function add(row, to, limit, unshift = 0) {
    for (const [base, shift] of row)
      if (base < limit) {
        let j = (shift + z - unshift) % z;
        for (let p = 0; p < z; p++) {
          word[to + p] ^= word[base + j++];
          if (j === z) j = 0;
        }
      }
  }
  const pivot = rows[bg === 1 ? 1 : 2].find(([base]) => base === K)[1];
  for (let r = 0; r < 4; r++) add(rows[r], K, K, pivot);
  for (let c = 1; c < rows.length; c++) add(rows[c < 4 ? c - 1 : c], K + c * z, K + c * z);
  return word;
}

export function codeword(bits, t) {
  if (bits.length !== t.A) throw Error('Payload size does not match the grant.');
  const packet = append(bits, t.A <= 3824 ? '16' : '24A');
  const output = new Uint8Array(t.G);
  let at = 0;
  for (let i = 0; i < t.C; i++) {
    const block = packet.subarray((i * t.B) / t.C, ((i + 1) * t.B) / t.C);
    const word = encodeBlock(t.C === 1 ? block : append(block, '24B'), t);
    for (const index of t.mapping[i]) output[at++] = word[index];
  }
  return output;
}

// Positive LLR means a zero. Apply a normalized min-sum update immediately
// after each lifted check layer, terminating when all hard checks agree.
function decodeBlock(belief, { rows, z, useful }) {
  const messages = rows.map((row) => new Float32Array(row.length * z));
  const vars = new Uint32Array(Math.max(...rows.map((row) => row.length)));
  let healthy = false,
    iterations = 0;
  for (; iterations < 16 && !healthy; ) {
    iterations++;
    for (let r = 0; r < rows.length; r++) {
      const row = rows[r],
        memory = messages[r];
      for (let j = 0; j < z; j++) {
        const first = j * row.length;
        let lo = Infinity,
          next = Infinity,
          at = -1,
          xor = 0;
        for (let e = 0; e < row.length; e++) {
          const base = row[e][0],
            p = j + row[e][1],
            v = base + (p < z ? p : p - z);
          vars[e] = v;
          const soft = belief[v] - memory[first + e];
          belief[v] = soft;
          const a = Math.abs(soft);
          xor ^= soft < 0;
          if (a < lo) {
            next = lo;
            lo = a;
            at = e;
          } else if (a < next) next = a;
        }
        for (let e = 0; e < row.length; e++) {
          const v = vars[e];
          const update = (xor ^ (belief[v] < 0) ? -0.8 : 0.8) * (e === at ? next : lo);
          memory[first + e] = update;
          belief[v] += update;
        }
      }
    }
    healthy = true;
    check: for (const row of rows)
      for (let j = 0; j < z; j++) {
        let xor = 0;
        for (let e = 0; e < row.length; e++) {
          const p = j + row[e][1];
          xor ^= belief[row[e][0] + (p < z ? p : p - z)] < 0;
        }
        if (xor) {
          healthy = false;
          break check;
        }
      }
  }
  const decoded = belief.subarray(0, useful);
  return {
    bits: Uint8Array.from(decoded, (v) => v < 0),
    iterations,
    healthy: healthy && decoded.every((v) => Number.isFinite(v) && v !== 0),
  };
}
export function recover(llrs, t) {
  if (llrs.length !== t.G) throw Error('Unexpected shared-channel bit count.');
  const raw = new Uint8Array(t.B);
  let at = 0,
    iterations = 0,
    blocksValid = true,
    converged = true;
  for (let i = 0; i < t.C; i++) {
    const belief = new Float32Array(t.N);
    belief.fill(1e5, t.useful, t.K);
    for (const v of t.mapping[i]) belief[v] += llrs[at++];
    const d = decodeBlock(belief, t);
    iterations = Math.max(d.iterations, iterations);
    converged &&= d.healthy;
    if (t.C > 1 && checksum(d.bits, '24B')) blocksValid = false;
    raw.set(d.bits.subarray(0, t.B / t.C), (i * t.B) / t.C);
  }
  // A lone RV may carry no systematic evidence. A guessed all-zero packet
  // has zero CRC, so a failed parity check can never be promoted to a pass.
  const valid = converged && blocksValid && checksum(raw, t.A <= 3824 ? '16' : '24A') === 0;
  return { valid, converged, iterations, bits: raw.slice(0, t.A) };
}
