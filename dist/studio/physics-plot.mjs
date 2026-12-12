export const fmt = (x, d = 4) => (Number.isFinite(x) ? String(+x.toPrecision(d)) : '—');

function context(canvas, h) {
  const dpr = Math.min(devicePixelRatio || 1, 3);
  const w = canvas.getBoundingClientRect().width;
  canvas.width = w * dpr;
  canvas.height = h * dpr;
  const ctx = canvas.getContext('2d');
  ctx.scale(dpr, dpr);
  const style = getComputedStyle(canvas);
  const color = (k) => style.getPropertyValue('--' + k).trim();
  ctx.font = '11px ' + color('mono');
  ctx.fillStyle = color('muted');
  ctx.textBaseline = 'middle';
  return { ctx, w, h, color };
}

// Each pixel column includes the local extrema, even for long frames.
function compress(data, limit) {
  if (data.length <= limit * 2) return data;
  const stride = Math.ceil(data.length / limit);
  const out = [];
  for (let i = 0; i < data.length; i += stride) {
    let low = i,
      high = i;
    for (let j = i + 1; j < Math.min(i + stride, data.length); j++) {
      if (data[j][1] < data[low][1]) low = j;
      if (data[j][1] > data[high][1]) high = j;
    }
    out.push(data[Math.min(low, high)], data[Math.max(low, high)]);
  }
  return out;
}
export function chart(canvas, readout, points, unit, series, verticalUnit) {
  const { ctx, w, h, color } = context(canvas, 250);
  if (w <= 100) return;
  const left = 64,
    right = w - 26,
    top = 14,
    bottom = h - 34;
  const minX = points[0][0],
    maxX = points.at(-1)[0];
  let lo = Infinity,
    hi = -Infinity;
  for (const p of points)
    for (let i = 1; i <= series.length; i++) {
      lo = Math.min(lo, p[i]);
      hi = Math.max(hi, p[i]);
    }
  const extra = (hi - lo || Math.max(Math.abs(hi), 1)) * 0.05;
  lo -= extra;
  hi += extra;
  const x = (v) => left + ((right - left) * (v - minX)) / (maxX - minX);
  const y = (v) => bottom - ((v - lo) / (hi - lo)) * (bottom - top);
  ctx.strokeStyle = color('line');
  ctx.textAlign = 'right';
  ctx.beginPath();
  for (let i = 0; i <= 4; i++) {
    const value = lo + ((hi - lo) * i) / 4;
    ctx.moveTo(left, y(value));
    ctx.lineTo(right, y(value));
    ctx.fillText(fmt(value, 3), left - 10, y(value), left - 12);
  }
  ctx.stroke();
  const marks = w < 470 ? 2 : 5;
  ctx.textAlign = 'center';
  for (let i = 0; i <= marks; i++) {
    const t = minX + ((maxX - minX) * i) / marks;
    ctx.fillText(fmt(t, 3), x(t), h - 15, 44);
  }
  for (let i = 0; i < series.length; i++) {
    ctx.beginPath();
    const data = compress(
      points.map((p) => [p[0], p[i + 1]]),
      Math.round(w),
    );
    for (const [t, v] of data) ctx.lineTo(x(t), y(v));
    ctx.strokeStyle = i === 0 ? '#8896ab' : color('accent');
    ctx.lineWidth = i === 0 ? 1.4 : 2;
    ctx.lineJoin = 'round';
    ctx.stroke();
  }
  const describe = (pos) => {
    const mark = Math.round(Math.max(0, Math.min(1, (pos - left) / (right - left))) * (points.length - 1));
    let index = mark;
    if (pos > left && pos < right) {
      const t = minX + ((maxX - minX) * (pos - left)) / (right - left);
      while (index > 0 && points[index][0] > t) index--;
      while (index < points.length - 1 && points[index + 1][0] <= t) index++;
    }
    const p = points[index];
    readout.textContent = [
      fmt(p[0]) + ' ' + unit,
      ...series.map((label, i) => label + ' ' + fmt(p[i + 1]) + ' ' + verticalUnit),
    ].join('   ·   ');
  };
  describe(right);
  canvas.onpointermove = (e) => describe(e.clientX - canvas.getBoundingClientRect().left);
}

export function thermalMap(canvas, r) {
  const { ctx, w, h } = context(canvas, 195);
  const low = Math.min(...r.map),
    delta = r.boardPeak - low;
  for (let j = 0; j < r.ny; j++)
    for (let i = 0; i < r.nx; i++) {
      const t = delta > 1e-8 ? (r.map[j * r.nx + i] - low) / delta : 0;
      ctx.fillStyle = 'hsl(' + (245 + 154 * t) + ' 72% ' + (34 + t * 32) + '%)';
      ctx.fillRect((i * w) / r.nx, (j * h) / r.ny, w / r.nx + 1, h / r.ny + 1);
    }
}
export function potentialMap(canvas, r) {
  const { ctx, w, h } = context(canvas, 235);
  const limit = r.x[r.edge] + 2.5;
  const x = (v) => (w / 2) * (1 + v / limit);
  const y = (v) => h * (1 - v / 3.5);
  const nx = r.x.length;
  // Preserve coordinates of the graded mesh and mirror about the centre.
  for (let j = 0; r.y[j] < 3.5; j++) {
    for (let i = 0; r.x[i] < limit; i++) {
      const k = i + j * nx;
      const voltage = (r.v[k] + r.v[k + 1] + r.v[k + nx] + r.v[k + nx + 1]) * 0.25;
      ctx.fillStyle = 'hsl(' + (251 - voltage * 78) + ' 63% ' + (20 + voltage * 48) + '%)';
      for (const sign of [-1, 1]) {
        const a = x(r.x[i] * sign),
          b = x(r.x[i + 1] * sign);
        ctx.fillRect(Math.min(a, b), y(r.y[j + 1]), Math.abs(a - b) + 1, y(r.y[j]) - y(r.y[j + 1]) + 1);
      }
    }
  }
  ctx.fillStyle = '#fff5';
  ctx.fillRect(0, y(1), w, 1);
  ctx.fillStyle = '#fbc477';
  ctx.fillRect(x(-r.x[r.edge]), y(1) - 2, x(r.x[r.edge]) - x(-r.x[r.edge]), 4);
  ctx.fillRect(0, h - 4, w, 4);
  ctx.fillStyle = 'white';
  ctx.fillText('Air', 12, 18);
  ctx.fillText('Dielectric', 12, h - 20);
}
