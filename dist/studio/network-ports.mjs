// Port reduction. At each frequency the internal, outgoing waves b satisfy
// (I - Sii C)b = Sie a, where incident waves at the connected ports are C b.
// Eliminating b from the external equations gives See + Sei C (I - Sii C)^-1 Sie.
// The last two columns contain both excitations. Complex entries are interleaved.
export function reducePorts(external, internal, connections, sample) {
  const count = internal.length;
  const ports = internal.concat(external);
  const size = ports.length;
  const matrix = ports.map((port, i) => {
    const row = new Float64Array(2 * size);
    for (let j = 0; j < count; j++) {
      row[2 * j] = Number(i === j);
      // A matched load does not feed any waves back and needs no column.
      for (const [k, [u, v]] of connections.get(internal[j])) {
        const [a, b] = sample(port, k);
        row[2 * j] -= a * u - b * v;
        row[2 * j + 1] -= a * v + b * u;
      }
    }
    external.forEach((p, j) => row.set(sample(port, p), 2 * (count + j)));
    return row;
  });
  // Partial pivoting across the internal equations. Leave the external
  // rows at the bottom, in the same order as the requested port pair.
  for (let col = 0; col < count; col++) {
    const k = 2 * col;
    let pivot = col,
      best = 0;
    for (let i = col; i < count; i++) {
      const norm = matrix[i][k] ** 2 + matrix[i][k + 1] ** 2;
      if (norm > best) {
        pivot = i;
        best = norm;
      }
    }
    if (!Number.isFinite(best) || best < 1e-24)
      throw Error('Singular internal network. Check the port links and loads.');
    [matrix[col], matrix[pivot]] = [matrix[pivot], matrix[col]];
    const p = matrix[col];
    for (let i = col + 1; i < size; i++) {
      const r = matrix[i];
      if (r[k] === 0 && r[k + 1] === 0) continue;
      const x = (r[k] * p[k] + r[k + 1] * p[k + 1]) / best;
      const y = (r[k + 1] * p[k] - r[k] * p[k + 1]) / best;
      for (let j = k + 2; j < 2 * size; j += 2) {
        r[j] -= x * p[j] - y * p[j + 1];
        r[j + 1] -= x * p[j + 1] + y * p[j];
      }
    }
  }
  return external.flatMap((_, j) =>
    external.map((_, i) => {
      const row = matrix[count + i],
        k = 2 * (count + j);
      return [row[k], row[k + 1]];
    }),
  );
}
