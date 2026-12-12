import { spectrum } from './stream-core.mjs';
export const db = (x) => (Number.isFinite(x) ? x.toFixed(2) : '−∞');
export function frequency(hz) {
  const scale = Math.abs(hz) >= 1e6 ? 1e6 : Math.abs(hz) >= 1e3 ? 1e3 : 1;
  return Number((hz / scale).toPrecision(5)) + ' ' + (scale === 1e6 ? 'MHz' : scale === 1e3 ? 'kHz' : 'Hz');
}
const time = (x) =>
  Math.abs(x) >= 1e-3 ? Number((x * 1e3).toPrecision(5)) + ' ms' : Number((x * 1e6).toPrecision(5)) + ' µs';

export function plot(canvas, data, settings, cursor) {
  const box = canvas.getBoundingClientRect(),
    width = box.width,
    height = box.height;
  const ratio = Math.min(3, window.devicePixelRatio || 1);
  canvas.width = width * ratio;
  canvas.height = height * ratio;
  const ctx = canvas.getContext('2d'),
    css = getComputedStyle(canvas);
  const a = css.getPropertyValue('--accent'),
    b = css.getPropertyValue('--good');
  const muted = css.getPropertyValue('--muted'),
    grid = css.getPropertyValue('--line');
  ctx.scale(ratio, ratio);
  ctx.font = '11px ui-monospace, monospace';
  const empty = () => ({ readout: '', peak: '—', legend: '', second: '' });
  if (!data || width < 120) return empty();
  const { reading: r, source } = data;
  const samples = r.samples,
    fs = r.rate,
    total = samples.length / 2;
  const n = Math.min(settings.size, 2 ** Math.floor(Math.log2(total)));
  if (n < 2) return empty();
  const x0 = 48,
    y0 = 15,
    w = width - x0 - 10,
    h = height - y0 - 32;
  function gridLines(min, max, format, axis) {
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let i = 0; i <= 4; i++) {
      const y = y0 + (h * i) / 4;
      ctx.moveTo(x0, y);
      ctx.lineTo(x0 + w, y);
      ctx.textAlign = 'right';
      ctx.fillStyle = muted;
      ctx.fillText(format(max - ((max - min) * i) / 4), x0 - 8, y + 4);
    }
    const ticks = w < 390 ? 2 : 4;
    for (let i = 0; i <= ticks; i++) {
      const x = x0 + (w * i) / ticks;
      ctx.moveTo(x, y0);
      ctx.lineTo(x, y0 + h);
      ctx.textAlign = i === 0 ? 'left' : i === ticks ? 'right' : 'center';
      ctx.fillText(axis(i / ticks), x, height - 8);
    }
    ctx.strokeStyle = grid;
    ctx.stroke();
  }
  function trace(values, color, low, high, xSpan = values.length - 1, alpha = 1) {
    const y = (v) => y0 + h * Math.max(0, Math.min(1, (high - v) / (high - low)));
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.6;
    ctx.globalAlpha = alpha;
    ctx.beginPath();
    for (let i = 0; i < values.length; i++) ctx.lineTo(x0 + (w * i) / xSpan, y(values[i]));
    ctx.stroke();
    ctx.globalAlpha = 1;
  }
  function marker(i, span) {
    const x = x0 + (w * i) / span;
    ctx.beginPath();
    ctx.setLineDash([4, 3]);
    ctx.moveTo(x, y0);
    ctx.lineTo(x, y0 + h);
    ctx.strokeStyle = muted;
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.setLineDash([]);
  }
  const pos = cursor == null ? null : Math.min(1, Math.max(0, (cursor - x0) / w));
  if (settings.view === 'Waterfall') {
    if (total < 64) return { ...empty(), readout: 'Waterfall requires at least 64 I/Q pairs.' };
    const bins = Math.min(256, 2 ** Math.floor(Math.log2(total / 4)));
    const hop = bins / 4,
      rows = Math.floor((total - bins) / hop) + 1;
    const amplitude = new Float64Array(rows * bins);
    let max = -Infinity;
    for (let i = 0; i < rows; i++) {
      const frame = spectrum(samples.subarray(i * hop * 2, (i * hop + bins) * 2), settings.window);
      amplitude.set(frame, i * bins);
      max = Math.max(max, ...frame);
    }
    const offset = settings.cal === '' ? 0 : Number(settings.cal),
      unit = settings.cal === '' ? ' dBFS' : ' dBm';
    const raster = document.createElement('canvas');
    raster.width = bins;
    raster.height = rows;
    const context = raster.getContext('2d'),
      image = context.createImageData(bins, rows);
    if (!Number.isFinite(max)) max = 0;
    for (let j = 0; j < amplitude.length; j++) {
      const t = Math.max(0, Math.min(1, (amplitude[j] - max + 75) / 75));
      image.data.set([26 + 53 * t + 160 * t ** 6, 26 + 175 * t, 62 + 180 * Math.sin(t * 2.7), 255], j * 4);
    }
    context.putImageData(image, 0, 0);
    const span = ((rows - 1) * hop) / fs,
      scale = span < 1e-3 ? 1e6 : 1e3;
    gridLines(
      0,
      span * scale,
      (x) => Number((span * scale - x).toPrecision(3)),
      (f) => frequency((f - 0.5) * fs),
    );
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(raster, x0, y0, w, h);
    return {
      readout:
        bins +
        ' bins · ' +
        (scale === 1e6 ? 'µs' : 'ms') +
        ' ↓ · ' +
        db(max - 75 + offset) +
        ' to ' +
        db(max + offset) +
        unit,
      peak: time(span),
      legend: 'STFT',
      second: '',
    };
  }
  let tail = samples.subarray(-n * 2);
  if (settings.view === 'Time') {
    let start = total - n,
      triggered = false;
    if (settings.trigger) {
      for (let k = total - n + Math.floor(n / 4); k >= Math.max(1, Math.floor(n / 4)); k--) {
        if (samples[2 * k - 2] < settings.threshold && samples[2 * k] >= settings.threshold) {
          start = k - Math.floor(n / 4);
          triggered = true;
          tail = samples.subarray(start * 2, (start + n) * 2);
          break;
        }
      }
    }
    let max = 0.001;
    const i = new Float32Array(n),
      q = new Float32Array(n);
    for (let j = 0; j < n; j++) {
      i[j] = tail[j * 2];
      q[j] = tail[j * 2 + 1];
      max = Math.max(max, Math.abs(i[j]), Math.abs(q[j]));
    }
    const limit = Number((max * 1.1).toPrecision(2));
    gridLines(
      -limit,
      limit,
      (x) => Number(x.toPrecision(3)),
      (f) => time((f * (n - 1) + start - total + 1) / fs),
    );
    trace(q, b, -limit, limit, n - 1, 0.8);
    trace(i, a, -limit, limit);
    const j = Math.round((pos ?? 0.5) * (n - 1));
    marker(j, n - 1);
    return {
      readout:
        (settings.trigger ? (triggered ? 'Triggered · ' : 'Free running · ') : '') +
        't = ' +
        time((r.start + start + j) / fs) +
        '   I ' +
        i[j].toFixed(4) +
        '   Q ' +
        q[j].toFixed(4),
      peak: time((r.count - 1) / fs),
      legend: 'I · FS',
      second: 'Q · FS',
    };
  }
  if (settings.view === 'I/Q') {
    let max = 0.001;
    for (const x of tail) max = Math.max(max, Math.abs(x));
    const limit = max * 1.1,
      side = Math.min(w, h);
    gridLines(
      (-limit * h) / side,
      (limit * h) / side,
      (x) => Number(x.toPrecision(3)),
      (f) => Number((((f - 0.5) * 2 * limit * w) / side).toPrecision(3)),
    );
    ctx.fillStyle = a;
    ctx.globalAlpha = 0.6;
    for (let i = 0; i < tail.length; i += 2)
      ctx.fillRect(
        x0 + w / 2 + (tail[i] * side) / (2 * limit) - 1,
        y0 + h / 2 - (tail[i + 1] * side) / (2 * limit) - 1,
        2.4,
        2.4,
      );
    return {
      readout: n + ' raw samples · I horizontal, Q vertical · FS',
      peak: db(r.peak) + ' dBFS',
      legend: 'I/Q',
      second: '',
    };
  }
  const values = spectrum(tail, settings.window);
  const other =
    settings.compare && source.id !== r.id && source.rate === r.rate
      ? spectrum(source.samples.subarray(-n * 2), settings.window)
      : null;
  const offset = settings.cal === '' ? 0 : Number(settings.cal);
  const peak = Math.max(...values);
  const top =
    Math.max(0, Math.ceil(Math.max(peak, other ? Math.max(...other) : -Infinity) / 10) * 10) + 10 + offset;
  const xLabel = (f) => frequency((f - 0.5) * fs);
  gridLines(top - offset - 120, top - offset, (x) => Number((x + offset).toFixed(1)), xLabel);
  if (other) trace(other, b, top - offset - 120, top - offset, n, 0.7);
  trace(values, a, top - offset - 120, top - offset, n);
  const j = pos === null ? values.indexOf(peak) : Math.min(n - 1, Math.round(pos * n));
  marker(j, n);
  const unit = settings.cal === '' ? ' dBFS' : ' dBm';
  return {
    legend: 'Probe' + unit,
    second: other ? 'Input' : '',
    peak: Number.isFinite(peak) ? xLabel(values.indexOf(peak) / n) : '—',
    readout:
      xLabel(j / n) +
      '  ·  ' +
      db(values[j] + offset) +
      unit +
      (other ? '  ·  Input ' + db(other[j] + offset) + unit : '') +
      '  ·  Δf ' +
      frequency(fs / n),
  };
}
