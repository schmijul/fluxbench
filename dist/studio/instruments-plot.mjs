import { traceIndex } from './instruments-logic.mjs';

export const compact = (x) => Number(x.toPrecision(5)).toString();
export function units(value, unit, digits = 5) {
  if (!value) return '0 ' + unit;
  const p = Math.max(-4, Math.min(4, Math.floor(Math.log10(Math.abs(value)) / 3)));
  return (
    Number((value / 1000 ** p).toPrecision(digits)) +
    ' ' +
    ['p', 'n', 'µ', 'm', '', 'k', 'M', 'G', 'T'][p + 4] +
    unit
  );
}
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));

export function createPlot(canvas, readout, onTime) {
  let data = null,
    selected = 0,
    pin = null,
    left = 0,
    right = 1,
    axis;
  const context = canvas.getContext('2d');
  function indexAt(pixel) {
    const u = clamp((pixel - axis.x) / axis.w, 0, 1);
    if (data.view === 'phase') return Math.round((left + 2) * ((right + 2) / (left + 2)) ** u - 2);
    return Math.round(left + u * (right - left));
  }
  function describe() {
    const { view, trace, samples, rate, values, x0, step } = data;
    const delta = pin === null ? '' : '   Δ ' + units((selected - pin) * step, values ? 'Hz' : 's', 7);
    const position = units(x0 + step * selected, values ? 'Hz' : 's', 8);
    if (trace) {
      const state = trace.levels[traceIndex(trace.samples, selected)];
      return position + '   ' + trace.names.map((name, i) => name + ' ' + state[i]).join(' · ') + delta;
    }
    if (view === 'time')
      return (
        position +
        '   I ' +
        compact(samples[selected * 2]) +
        '   Q ' +
        compact(samples[selected * 2 + 1]) +
        delta
      );
    const dv = pin === null ? '' : ' · ' + (values[selected] - values[pin]).toFixed(2) + ' dB';
    return (
      position +
      '   ' +
      values[selected].toFixed(2) +
      (view === 'phase' ? ' dBc/Hz' : ' dBFS/Hz') +
      (data.limits?.[selected] != null ? '   Limit ' + data.limits[selected].toFixed(2) + ' dBc/Hz' : '') +
      delta +
      dv
    );
  }
  function draw() {
    if (!data) return;
    const { view, values, trace, samples, x0, step, peak, channels, limits } = data;
    const style = getComputedStyle(canvas),
      color = (name) => style.getPropertyValue('--' + name).trim();
    const width = canvas.clientWidth,
      height = canvas.clientHeight,
      scale = Math.min(2, window.devicePixelRatio || 1);
    if (!width || !height) return;
    canvas.width = width * scale;
    canvas.height = height * scale;
    const ctx = context;
    ctx.scale(scale, scale);
    ctx.font = '11px ' + style.getPropertyValue('--mono');
    ctx.lineWidth = 1;
    const x = 42,
      y = 14,
      w = width - x - 16,
      h = height - y - 34;
    axis = { x, w };
    const ratio = (i) =>
      view === 'phase'
        ? Math.log((i + 2) / (left + 2)) / Math.log((right + 2) / (left + 2))
        : (i - left) / (right - left);
    const px = (i) => x + w * ratio(i);
    function line(a, b, c, d, ink = 'line') {
      ctx.beginPath();
      ctx.moveTo(a, b);
      ctx.lineTo(c, d);
      ctx.strokeStyle = color(ink);
      ctx.stroke();
    }
    ctx.fillStyle = color('muted');
    if (channels) {
      const { center, width, spacing } = channels;
      for (let i = -1; i <= 1; i++) {
        const a = clamp(px((center + i * spacing - width / 2 - x0) / step), x, x + w);
        const b = clamp(px((center + i * spacing + width / 2 - x0) / step), x, x + w);
        ctx.save();
        ctx.fillStyle = color(i ? 'muted' : 'accent');
        ctx.globalAlpha = i ? 0.055 : 0.1;
        ctx.fillRect(a, y, b - a, h);
        ctx.restore();
      }
    }
    const ticks = clamp(Math.floor(w / 95), 2, 8);
    let prev = -100;
    for (let i = 0; i <= ticks; i++) {
      const k = indexAt(x + (w * i) / ticks),
        a = px(k);
      if (a - prev < 55) continue;
      prev = a;
      line(a, y, a, y + h);
      ctx.textAlign = i === ticks ? 'right' : i === 0 ? 'left' : 'center';
      ctx.fillText(units(x0 + k * step, values ? 'Hz' : 's', 4), a, height - 9);
    }
    ctx.textAlign = 'right';
    if (trace) {
      const { samples: times, names, levels } = trace;
      const begin = traceIndex(times, left);
      names.forEach((name, j) => {
        const row = h / names.length;
        const b = y + row * j;
        const level = (i) => b + row * (levels[i][j] ? 0.22 : 0.78);
        ctx.fillText(name, x - 8, b + row / 2 + 4);
        line(x, b + row, x + w, b + row);
        ctx.strokeStyle = color(j % 2 ? 'good' : 'accent');
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(x, level(begin));
        let i = begin + 1;
        for (; i < times.length && times[i] <= right; i++) {
          const a = px(times[i]);
          ctx.lineTo(a, level(i - 1));
          ctx.lineTo(a, level(i));
        }
        ctx.lineTo(x + w, level(i - 1));
        ctx.stroke();
      });
    } else {
      let top, bottom;
      if (values) {
        let max = -300;
        for (let i = left; i <= right; i++) max = Math.max(max, values[i], limits?.[i] ?? -Infinity);
        top = Math.max(-200, Math.ceil(max / 10) * 10 + 10);
        bottom = Math.max(-300, top - 120);
      } else {
        top = 10 ** (peak / 20) * 1.1;
        bottom = -top;
      }
      const py = (v) => y + (h * (top - v)) / (top - bottom);
      for (let i = 0; i <= 4; i++) {
        const v = bottom + ((top - bottom) * i) / 4;
        line(x, py(v), x + w, py(v));
        ctx.fillText(compact(v), x - 7, py(v) + 4, 36);
      }
      ctx.save();
      ctx.beginPath();
      ctx.rect(x, y, w, h);
      ctx.clip();
      ctx.lineWidth = 1.35;
      for (let j = 0; j < (values ? 1 : 2); j++) {
        ctx.strokeStyle = color(j ? 'good' : 'accent');
        ctx.beginPath();
        // Keep local extrema for dense records. A stride would hide narrow spurs.
        let col = -1,
          min = 0,
          max = 0,
          a = x;
        function flush() {
          if (col < 0) return;
          ctx.lineTo(a, py(max));
          if (min !== max) ctx.lineTo(a, py(min));
        }
        for (let i = left; i <= right; i++) {
          const b = px(i),
            v = values ? values[i] : samples[2 * i + j];
          if (Math.floor(b) !== col) {
            flush();
            col = Math.floor(b);
            a = b;
            min = max = v;
          } else {
            min = Math.min(min, v);
            max = Math.max(max, v);
          }
        }
        flush();
        ctx.stroke();
      }
      if (limits) {
        ctx.strokeStyle = color('bad');
        ctx.setLineDash([6, 3]);
        ctx.beginPath();
        for (let i = left; i <= right; i++) if (limits[i] !== null) ctx.lineTo(px(i), py(limits[i]));
        ctx.stroke();
      }
      ctx.restore();
    }
    ctx.lineWidth = 1;
    if (pin !== null && pin >= left && pin <= right) {
      ctx.setLineDash([4, 3]);
      line(px(pin), y, px(pin), y + h, 'muted');
      ctx.setLineDash([]);
    }
    line(px(selected), y, px(selected), y + h, 'ink');
    readout.textContent = describe();
    canvas.setAttribute('aria-valuetext', readout.textContent);
    canvas.setAttribute('aria-valuemin', left);
    canvas.setAttribute('aria-valuemax', right);
    canvas.setAttribute('aria-valuenow', selected);
    if (!values) onTime?.(selected * step);
  }
  function focus(index, span = right - left) {
    if (!data) return;
    selected = clamp(Math.round(index), 0, data.length - 1);
    span = Math.min(data.length - 1, Math.max(4, Math.round(span)));
    left = clamp(selected - Math.floor(span / 2), 0, data.length - 1 - span);
    right = left + span;
    draw();
  }
  function seek(event) {
    if (!data || !axis) return;
    selected = clamp(indexAt(event.clientX - canvas.getBoundingClientRect().left), left, right);
    draw();
  }
  canvas.onpointerdown = (e) => {
    canvas.setPointerCapture(e.pointerId);
    seek(e);
  };
  canvas.onpointermove = (e) => {
    if (canvas.hasPointerCapture(e.pointerId)) seek(e);
  };
  canvas.onkeydown = (e) => {
    if (!data) return;
    const delta = { ArrowLeft: -1, ArrowRight: 1, ArrowDown: -1, ArrowUp: 1, Home: -Infinity, End: Infinity }[
      e.key
    ];
    if (delta === undefined) return;
    e.preventDefault();
    selected = clamp(selected + delta * (e.shiftKey ? 10 : 1), 0, data.length - 1);
    if (selected < left || selected > right) focus(selected);
    else draw();
  };
  const observer = new ResizeObserver(draw);
  observer.observe(canvas);
  const theme = new MutationObserver(draw);
  theme.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  return {
    set(next) {
      data = next;
      pin = null;
      if (!next) {
        readout.textContent = '';
        return;
      }
      const { values, view, length } = next;
      let initial = 0;
      if (values) for (let i = 1; i < length; i++) if (values[i] > values[initial]) initial = i;
      focus(next.initial ?? initial, view === 'time' ? 255 : length - 1);
    },
    focus,
    position: () => selected,
    zoom(factor) {
      focus(selected, (right - left) * factor);
    },
    fit() {
      if (data) focus(selected, data.length - 1);
    },
    pin() {
      pin = pin === null ? selected : null;
      draw();
      return pin !== null;
    },
    destroy() {
      observer.disconnect();
      theme.disconnect();
    },
  };
}
