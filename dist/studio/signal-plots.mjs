import { sweepRows } from './ber-theory.mjs';
export const titles = {
  constellation: 'Constellation',
  spectrum: 'Spectrum',
  time: 'Oscilloscope',
  evmCarrier: 'Carrier EVM',
  evmSymbol: 'Symbol EVM',
  impulse: 'Impulse response',
  response: 'Channel gain',
  grid: 'Resource grid',
  ccdf: 'Power CCDF',
  sweep: 'BER vs. SNR',
};

const format = (n) =>
  !Number.isFinite(n)
    ? '—'
    : Math.abs(n) > 99999 || (n && Math.abs(n) < 0.001)
      ? n.toExponential(2)
      : +n.toPrecision(4) + '';
const series = (label, points) => ({ label, points });
const indexed = (label, values, start = 0, step = 1) =>
  series(
    label,
    Array.from(values, (v, i) => [start + i * step, v]),
  );
export function traces(
  key,
  data,
  { offset = 0, length = 128, source = 'rx', fftSize = 0, mode = 'avg', span = 1, berUnit = 'esn0' } = {},
) {
  const { config: c } = data;
  switch (key) {
    case 'constellation':
      return {
        x: 'I',
        y: 'Q',
        dots: true,
        lines: [series('RX', data.constellation), series('Target', data.reference)],
      };
    case 'ccdf':
      return {
        x: 'dB',
        y: '%',
        lines: ['Rx', 'Tx'].map((n) => indexed(n.toUpperCase(), data['ccdf' + n], 0, 0.25)),
      };
    case 'spectrum': {
      const rate = c.sampleRate / 1e6;
      return {
        x: 'MHz',
        y: 'dBFS',
        lines: ['Rx', 'Tx'].map((n) => {
          const bins = data['spectrum' + n].length;
          const values = data['analyzer' + n][Math.min(fftSize || bins, bins)][mode];
          const start = ((1 - span) * values.length) / 2;
          return indexed(
            n.toUpperCase(),
            values.slice(start, values.length - start),
            (-span * rate) / 2,
            rate / values.length,
          );
        }),
      };
    }
    case 'time': {
      const samples = data[source],
        start = Math.min(offset, samples.length / 2 - 1);
      const n = Math.min(length, samples.length / 2 - start);
      return {
        x: 'µs',
        y: 'FS',
        lines: ['I', 'Q'].map((name, lane) =>
          series(
            name,
            Array.from({ length: n }, (_, i) => [
              ((i + start) * 1e6) / c.sampleRate,
              samples[(i + start) * 2 + lane],
            ]),
          ),
        ),
      };
    }
    case 'evmCarrier':
      return {
        x: 'Bin',
        y: '%',
        lines: [
          series(
            'RMS',
            Array.from(data.carriers, (bin, i) => [bin, data.evmCarrier[i]]),
          ),
        ],
      };
    case 'evmSymbol':
      return { x: 'Symbol', y: '%', lines: [indexed('RMS', data.evmSymbol, 1)] };
    case 'impulse':
      return { x: 'Sample', y: 'dB', lines: [indexed('Estimate', data.impulse)] };
    case 'response':
      return { x: 'Bin', y: 'dB', lines: [indexed('Estimate', data.response, -data.response.length / 2)] };

    case 'sweep': {
      const rows = sweepRows(data, berUnit);
      const points = key => rows.map(row=>[row.displayDb,row[key]]);
      return {
        x: berUnit==='snr' ? 'Sample SNR (dB)' : berUnit==='ebn0' ? 'Eb/N0 (dB)' : 'Es/N0 (dB)',
        y: 'BER', logY: true,
        lines: [
          series('Observed',points('positive')),
          { ...series('0 errors limit',points('upper').filter(pair=>pair[1]!==null)), markerOnly:true },
          ...(rows.some(row=>row.theory!==null) ? [series('AWGN theory',points('theory'))] : []),
        ],
      };
    }
  }
}

export function asCsv(key, data, options) {
  if (key === 'grid') {
    const {
      config: { fft },
      resources,
      carriers,
      pilots,
    } = data;
    const rows = ['symbol,bin,type,relativePower'];
    for (let symbol = 0; symbol < resources.length / fft; symbol++) {
      for (const [type, bins] of [
        ['data', carriers],
        ['pilot', pilots],
      ]) {
        for (const bin of bins)
          rows.push([symbol + 1, bin, type, resources[symbol * fft + fft / 2 + bin]].join(','));
      }
    }
    return rows.join('\n');
  }
  if (key === 'sweep')
    return [
      'esN0Db,ebN0Db,observedBer,errors,bits,zeroErrorUpper95,theoryBer,estimatedAwgnPenaltyDb,ser,evmPercent',
      ...sweepRows(data,options?.berUnit).map(r=>[r.snr,r.ebN0Db,r.ber,r.errors,r.bits,r.upper,r.theory,r.loss,r.ser,r.evm].join(',')),
    ].join('\n');
  const { x, y, lines } = traces(key, data, options);
  return [
    `series,${x},${y}`,
    ...lines.flatMap(({ label, points }) => points.map(([a, b]) => [label, a, b].join(','))),
  ].join('\n');
}

// Scale to the plot's CSS dimensions, independent of the display pixel ratio.
export function draw(canvas, key, data, reference, options) {
  const styles = getComputedStyle(canvas),
    css = (key) => styles.getPropertyValue('--' + key);
  const colors = [css('accent'), css('good'), '#d58730', '#777'];
  const ratio = Math.min(3, window.devicePixelRatio || 1);
  const { width: w, height: h } = canvas.getBoundingClientRect();
  if (!w || !h) return;
  canvas.width = Math.round(w * ratio);
  canvas.height = Math.round(h * ratio);
  const ctx = canvas.getContext('2d');
  ctx.scale(ratio, ratio);
  ctx.font = '11px ui-monospace, monospace';
  const left = key === 'constellation' || key==='sweep' ? Math.ceil(ctx.measureText('-1.23e+123').width) + 10 : 48,
    top = key==='sweep' ? 54 : 24,
    right = w - 19,
    bottom = h - 28;
  ctx.font = '11px ui-monospace, monospace';
  if (key === 'grid') {
    const {
      config: { fft },
      resources,
      pilots,
      carriers,
    } = data;
    const count = resources.length / fft;
    const dx = (right - left) / fft,
      dy = (bottom - top) / count;
    const pilotSet = new Set(pilots);
    ctx.fillStyle = css('muted');
    ctx.fillText('Slot', 5, 12);
    ctx.textAlign = 'right';
    ctx.fillText('Bin', right, 12);
    for (let i = 0; i < count; i++) {
      if (i % Math.ceil(count / 6) === 0) ctx.fillText(i + 1, left - 8, top + (i + 0.5) * dy + 4);
    }
    for (let i = 0; i <= 4; i++) {
      ctx.textAlign = i === 4 ? 'right' : 'center';
      ctx.fillText((i / 4 - 0.5) * fft, left + (i * (right - left)) / 4, bottom + 18);
    }
    ctx.textAlign = 'left';
    ctx.fillStyle = css('accent');
    ctx.fillText('Data power', left, 12);
    ctx.fillStyle = css('good');
    ctx.fillText('Pilots', left + 90, 12);
    for (const [type, bins] of [
      ['accent', carriers],
      ['good', pilots],
    ]) {
      ctx.fillStyle = css(type);
      for (const bin of bins)
        for (let i = 0; i < count; i++) {
          const level = resources[i * fft + fft / 2 + bin];
          ctx.globalAlpha = type === 'good' ? 1 : Math.min(1, 0.12 + 0.46 * level);
          ctx.fillRect(
            left + (bin + fft / 2) * dx,
            top + i * dy,
            Math.max(1, dx - (dx > 4 ? 0.7 : 0)),
            dy - (dy > 3 ? 0.6 : 0),
          );
        }
    }
    ctx.globalAlpha = 1;
    return ({ offsetX, offsetY }) => {
      const i = Math.floor((offsetY - top) / dy),
        k = Math.floor((offsetX - left) / dx),
        bin = k - fft / 2;
      if (i < 0 || i >= count || k < 0 || k >= fft) return 'Move over a resource element';
      const j = carriers.indexOf(bin);
      const description =
        j >= 0 ? 'EVM ' + format(data.evmCarrier[j]) + '%' : pilotSet.has(bin) ? 'Pilot' : 'Null';
      return 'S' + (i + 1) + ' · ' + bin + ' · P ' + format(resources[i * fft + k]) + ' · ' + description;
    };
  }
  const { x, y, lines, dots, logY } = traces(key, data, options);
  if (reference && (key !== 'sweep' || reference.sweep)) {
    if(logY) {
      const [observed,upper] = traces(key,reference,options).lines;
      lines.push({...observed,label:'Pinned'});
      if(upper.points.length) lines.push({...upper,label:'Pinned 0 errors'});
    } else lines.push({ ...traces(key, reference, options).lines[0], label: 'Pinned' });
  }
  let xmin = Infinity,
    xmax = -Infinity,
    ymin = Infinity,
    ymax = -Infinity;
  for (const { points } of lines)
    for (const [a,b] of points) {
      if (!Number.isFinite(a) || !Number.isFinite(b) || (logY && b<=0)) continue;
      xmin=Math.min(xmin,a);
      xmax=Math.max(xmax,a);
      ymin=Math.min(ymin,logY?Math.log10(b):b);
      ymax=Math.max(ymax,logY?Math.log10(b):b);
    }
  if (!Number.isFinite(xmin)) return;
  if (key === 'spectrum') xmax = -xmin;
  if (xmin === xmax) {
    xmin -= 1;
    xmax += 1;
  }
  if (logY) {
    ymin=Math.floor(ymin); ymax=Math.min(0,Math.ceil(ymax));
    if(ymin===ymax) ymin-=1;
  } else if (dots) {
    const m = Math.max(1.2, ...[xmin, xmax, ymin, ymax].map(Math.abs)) * 1.07;
    const aspect = (right - left) / (bottom - top);
    xmax = m * Math.max(1, aspect);
    ymax = m * Math.max(1, 1 / aspect);
    xmin = -xmax;
    ymin = -ymax;
  } else {
    if (key.startsWith('evm') || key === 'sweep') ymin = 0;
    const pad = (ymax - ymin) * 0.06 || Math.max(0.01, Math.abs(ymax) * 0.05);
    if (ymin !== 0) ymin -= pad;
    ymax += pad;
  }
  const cx = (a) => left + ((a - xmin) * (right - left)) / (xmax - xmin);
  const yCoordinate = (value) => bottom - ((value - ymin) * (bottom - top)) / (ymax - ymin);
  const cy = (b) => yCoordinate(logY ? Math.log10(b) : b);
  ctx.font = '11px ui-monospace, monospace';
  ctx.lineWidth = 1;
  const grid = (a, b, c, d, zero) => {
    ctx.strokeStyle = zero ? css('muted') : css('line');
    ctx.beginPath();
    ctx.moveTo(a, b);
    ctx.lineTo(c, d);
    ctx.stroke();
  };
  ctx.fillStyle = css('muted');
  const ticks = right - left < 265 ? 2 : 4;
  for (let i = 0; i <= ticks; i++) {
    const a = xmin + ((xmax - xmin) * i) / ticks;
    grid(cx(a), top, cx(a), bottom, a === 0);
    ctx.textAlign = i === ticks ? 'right' : 'center';
    ctx.fillText(format(a), cx(a), bottom + 18);
  }
  ctx.textAlign = 'right';
  const yTicks=logY ? Array.from({length:Math.floor((ymax-ymin)/Math.max(1,Math.ceil((ymax-ymin)/4)))+1},(_,i)=>ymin+i*Math.max(1,Math.ceil((ymax-ymin)/4))) : Array.from({length:5},(_,i)=>ymin+(ymax-ymin)*i/4);
  for (const b of yTicks) {
    // The log-grid tick is an exponent, possibly below -323. Never
    // reconstruct its value: 10**-324 underflows to zero.
    const position = yCoordinate(b);
    grid(left, position, right, position, !logY && b === 0);
    ctx.fillText(logY ? '1e' + b : format(b), left - 9, position + 4);
  }
  ctx.fillText(y, left - 9, 12);
  ctx.fillText(x, right, 12);
  let legend = logY ? 5 : left, legendY=logY ? 25 : 11;
  ctx.save();
  lines.forEach(({ label, points, markerOnly }, k) => {
    const color = label.startsWith('Pinned') ? colors[3] : colors[k%3];
    ctx.fillStyle = color;
    ctx.strokeStyle = color;
    ctx.textAlign = 'left';
    if(logY && legend+ctx.measureText(label).width+26>right && legend>5){legend=5;legendY+=12;}
    ctx.fillRect(legend, legendY-5, 9, 3);
    ctx.fillText(label, legend + 13, legendY);
    legend += ctx.measureText(label).width + 26;
    ctx.save();
    ctx.beginPath();
    ctx.rect(left - 2, top - 2, right - left + 4, bottom - top + 4);
    ctx.clip();
    ctx.beginPath();
    if (label.startsWith('Pinned')) ctx.setLineDash([4, 3]);
    ctx.lineWidth = k === 0 ? 1.6 : 1;
    ctx.globalAlpha = dots ? (k === 0 ? 0.58 : 0.85) : k === 0 ? 1 : 0.74;
    let started=false;
    for (const [a, b] of points) {
      if (!Number.isFinite(a) || !Number.isFinite(b) || (logY && b<=0)) {started=false;continue;}
      const u = cx(a),
        v = cy(b);
      if(markerOnly){ctx.strokeRect(u-3,v-3,6,6);continue;}
      if (dots || points.length === 1) ctx.fillRect(u - 1.25, v - 1.25, 2.5, 2.5);
      else {
        if(started) ctx.lineTo(u,v); else ctx.moveTo(u,v);
        started=true;
        if (key === 'sweep') ctx.fillRect(u - 2, v - 2, 4, 4);
      }
    }
    ctx.stroke();
    ctx.restore();
  });
  ctx.restore();
  let anchor = null;
  return ({ offsetX, offsetY }, toggle = false) => {
    const nearest = lines[0].points.reduce((best, p) => (distanceTo(p) < distanceTo(best) ? p : best));
    function distanceTo([a, b]) {
      return Math.abs(cx(a) - offsetX) + (dots ? Math.abs(cy(b) - offsetY) : 0);
    }
    const [a, b] = nearest;
    if(logY){
      const row=sweepRows(data,options?.berUnit).find(r=>r.displayDb===a);
      const loss=row.loss===null?'': ' · estimated AWGN penalty '+format(row.loss)+' dB';
      return x+' '+format(a)+' · '+(row.upper!==null?'0 errors / '+row.bits+' bits; 95% upper limit '+format(row.upper):'observed BER '+format(b))+
        (row.theory===null?' · theory unavailable or below numerical range':' · AWGN theory '+format(row.theory))+loss;
    }
    if (toggle) {
      anchor = anchor ? null : nearest;
      if (anchor) {
        ctx.beginPath();
        ctx.fillStyle = css('ink');
        ctx.arc(cx(a), cy(b), 4, 0, 2 * Math.PI);
        ctx.fill();
      }
    }
    if (anchor) return 'Δ ' + x + ' ' + format(a - anchor[0]) + ' · Δ ' + y + ' ' + format(b - anchor[1]);
    return lines[0].label + ' · ' + x + ' ' + format(a) + ' · ' + y + ' ' + format(b);
  };
}
