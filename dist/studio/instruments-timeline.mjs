// Relative time only. Synchronizing a hardware epoch with the beginning of a
// recording is an explicit acquisition step, never inferred from wall time.
export function readEvents(value) {
  if (value?.format !== 'fluxbench.events.v1' || !Array.isArray(value.events) || value.events.length > 2000)
    throw Error('Use a Fluxbench event file with up to 2,000 events.');
  return value.events
    .map((event) => {
      const { source, time, label } = event || {};
      if (
        !['FPGA', 'SCPI'].includes(source) ||
        !Number.isFinite(time) ||
        time < 0 ||
        typeof label !== 'string' ||
        !label.trim() ||
        label.length > 160
      )
        throw Error('Each event needs a source, non-negative time in seconds and a short label.');
      return { source, time, label };
    })
    .sort((a, b) => a.time - b.time);
}
export function timeWindow(length, rate, cursor, size) {
  const count = Math.min(size, 2 ** Math.floor(Math.log2(length)));
  const index = Math.round(cursor * rate);
  if (!Number.isSafeInteger(index) || index < 0 || index >= length)
    throw Error('Cursor outside recording. Set the time to zero or move it within the signal.');
  const start = Math.max(0, Math.min(length - count, index - Math.floor(count / 2)));
  return { start, end: start + count };
}
export function symbolAt(frame, index) {
  if (!frame) return null;
  const symbol = Math.floor((index - frame.start) / frame.stride);
  if (symbol < 0 || symbol >= frame.evm.length) return null;
  const first = Math.ceil((symbol * frame.bins) / frame.decimation);
  const end = Math.ceil(((symbol + 1) * frame.bins) / frame.decimation);
  return { number: symbol + 1, evm: frame.evm[symbol], points: frame.points.slice(first, end) };
}
