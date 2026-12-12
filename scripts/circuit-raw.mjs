// ASCII raw files can contain several plots (.noise includes integrated noise).
// Parse by the declared dimensions. Never assume a fixed variable order.
export function readPlots(raw, limit = 4096) {
  const plots = [];
  for (const text of raw.trim().split(/\r?\n(?=Title:)/i)) {
    const n = Number(/^No\. Variables:\s*(\d+)/im.exec(text)?.[1]);
    const size = Number(/^No\. Points:\s*(\d+)/im.exec(text)?.[1]);
    const title = /^Plotname:[ \t]*(.+)$/im.exec(text)?.[1]?.trim();
    const flags = /^Flags:[ \t]*(real|complex)/im.exec(text)?.[1]?.toLowerCase();
    const header = /\nVariables:\s*([\s\S]+?)\r?\nValues:/i.exec(text)?.[1];
    if (!title || !flags || !header || !n || !size || size > limit || size * n > 1000000)
      throw Error('Missing or oversized SPICE result.');
    const variables = header
      .trim()
      .split(/\r?\n/)
      .map((line, i) => {
        const [index, name] = line.trim().split(/\s+/);
        if (+index !== i || !name) throw Error('Malformed SPICE variable.');
        return name.toLowerCase();
      });
    // ngspice 44 repeats the header before the first interpolated transient sample.
    const values = text
      .slice(text.lastIndexOf('Values:') + 7)
      .trim()
      .split(/\s+/);
    if (variables.length !== n || values.length !== size * (n + 1)) throw Error('Incomplete SPICE result.');
    const complex = flags === 'complex';
    const rows = [];
    let pos = 0;
    for (let i = 0; i < size; i++) {
      if (Number(values[pos++]) !== i) throw Error('Invalid SPICE sample index.');
      const row = [];
      for (const variable of variables) {
        const nums = values[pos++].split(',').map(Number);
        // ngspice leaves the imaginary part of frequency uninitialised.
        if (complex && variable === 'frequency') nums[1] = 0;
        if (nums.length !== (complex ? 2 : 1) || !nums.every(Number.isFinite))
          throw Error('Invalid SPICE data.');
        row.push(complex ? nums : nums[0]);
      }
      rows.push(row);
    }
    plots.push({ title, variables, complex, rows });
  }
  return plots;
}
