"""Generate an offline HTML view of a captured RF world."""

from contextlib import contextmanager
import json
import math
from pathlib import Path

import numpy as np


_CAPTURE_LIMIT = 16384


def _json_value(value):
    """Convert NumPy scalars and non-finite readings to portable JSON values."""
    if isinstance(value, np.generic):
        return _json_value(value.item())
    if isinstance(value, float) and not math.isfinite(value):
        return None
    if isinstance(value, dict):
        return {key: _json_value(item) for key, item in value.items()}
    if isinstance(value, (tuple, list)):
        return [_json_value(item) for item in value]
    return value


def _payload(snapshot):
    traces = []
    for trace in snapshot["traces"]:
        iq = np.asarray(trace["iq"])
        capture = iq[-_CAPTURE_LIMIT:]
        item = {key: value for key, value in trace.items() if key != "iq"}
        item["sample_count"] = len(iq)
        item["offset"] = len(iq) - len(capture)
        item["i"] = capture.real.tolist()
        item["q"] = capture.imag.tolist()
        traces.append(item)

    return json.dumps(
        _json_value({**snapshot, "traces": traces}),
        ensure_ascii=True,
        allow_nan=False,
        separators=(",", ":"),
    ).replace("<", "\\u003c")


def render(snapshot, path):
    """Write a self-contained HTML inspector and return its path."""
    payload = _payload(snapshot)
    destination = Path(path)
    destination.write_text(
        _HTML.replace("/* SNAPSHOT */", payload), encoding="utf-8"
    )
    return destination


_HTML = r"""<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>RF World Inspector · FluxBench</title>
<style>
:root {
  color-scheme: dark;
  --bg: #0c111a;
  --panel: #141d2a;
  --plot: #101925;
  --line: #2a384a;
  --text: #eef4fa;
  --muted: #9fafc3;
  --mint: #55e8c2;
  --blue: #a4aaff;
  --mono: ui-monospace, SFMono-Regular, Consolas, monospace;
}
* { box-sizing: border-box; }
body { margin: 0; background: var(--bg); color: var(--text); font: 14px/1.5 system-ui, sans-serif; }
header { border-bottom: 1px solid var(--line); background: #101824; }
.masthead, main { width: min(1512px, 100%); margin: auto; padding: 20px 30px; }
.masthead { display: flex; align-items: center; justify-content: space-between; gap: 16px; }
.brand { display: flex; align-items: center; gap: 14px; }
.mark { color: var(--mint); background: #173a3b; border: 1px solid #296365; border-radius: 9px; font: bold 15px var(--mono); display: grid; place-items: center; width: 43px; height: 43px; }
h1, h2, p { margin: 0; }
h1 { font-size: clamp(20px, 3vw, 26px); letter-spacing: -.035em; }
h2 { font-size: 15px; font-weight: 650; }
.kicker, label, .metric-label, .tag { color: var(--muted); font: 11px var(--mono); letter-spacing: .06em; text-transform: uppercase; }
.status { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; color: var(--muted); font: 12px var(--mono); }
.status span { padding: 6px 9px; border: 1px solid var(--line); border-radius: 6px; }
.status span:first-child { color: var(--mint); }
main { display: grid; gap: 16px; }
.panel { background: var(--panel); border: 1px solid var(--line); border-radius: 10px; min-width: 0; }
.topology { padding: 16px; }
.section-head, .plot-head { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 8px; }
.route { display: grid; grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr) auto minmax(0, 1fr); align-items: center; gap: 12px; margin-top: 12px; }
.arrow { color: var(--mint); }
.route label, .field label { display: grid; gap: 6px; }
select { min-width: 0; width: 100%; color: var(--text); background: var(--plot); border: 1px solid var(--line); border-radius: 6px; padding: 8px 10px; font: 13px system-ui, sans-serif; }
select:disabled { opacity: .7; }
.route-detail, .hint { margin-top: 10px; color: var(--muted); font-size: 12px; overflow-wrap: anywhere; }
.trace-controls { padding: 14px 16px; display: grid; grid-template-columns: minmax(160px, .75fr) minmax(200px, 2fr); gap: 20px; align-items: end; }
.timeline label { display: flex; justify-content: space-between; flex-wrap: wrap; gap: 6px; margin-bottom: 4px; }
input[type=range] { width: 100%; margin: 0; accent-color: var(--mint); }
select:focus-visible, input:focus-visible, summary:focus-visible { outline: 2px solid var(--mint); outline-offset: 3px; }
.layout { display: grid; grid-template-columns: minmax(0, 1fr) 260px; gap: 16px; align-items: start; }
.plots { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px; }
.plot { padding: 14px; }
.plot-head { margin-bottom: 10px; }
.legend { display: flex; gap: 10px; color: var(--muted); font: 11px var(--mono); }
.legend b { color: var(--mint); } .legend b.q { color: var(--blue); }
canvas { display: block; width: 100%; height: 244px; border-radius: 6px; background: var(--plot); }
.side { display: grid; gap: 16px; }
.side .panel { padding: 14px; }
.metrics { margin: 9px 0 0; }
.metrics div { display: flex; align-items: baseline; justify-content: space-between; gap: 10px; padding: 9px 0; border-top: 1px solid var(--line); }
.metrics .clipping dt, .metrics .clipping dd { color: #ffce8b; }
.metrics dd { margin: 0; font: 12px var(--mono); text-align: right; overflow-wrap: anywhere; }
details summary { cursor: pointer; font-weight: 650; }
.footer { color: var(--muted); font: 11px var(--mono); }
@media (max-width: 1050px) { .layout { grid-template-columns: 1fr; } .side { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
@media (max-width: 650px) {
  .masthead, main { padding: 14px; }
  .masthead { align-items: flex-start; flex-direction: column; }
  .route { grid-template-columns: 1fr; gap: 8px; }
  .arrow { display: none; }
  .plots, .side, .trace-controls { grid-template-columns: 1fr; }
}
</style>
</head>
<body>
<header><div class="masthead">
  <div class="brand"><div class="mark" aria-hidden="true">FB</div><div><div class="kicker">FluxBench / RF Lab</div><h1>RF World Inspector</h1></div></div>
  <div class="status"><span id="mode">Offline snapshot</span><span id="seed"></span><span id="worldTime"></span></div>
</div></header>
<main>
<section class="panel topology" aria-labelledby="topologyTitle">
  <div class="section-head"><h2 id="topologyTitle">Signal path</h2><span class="tag" id="topologyCount"></span></div>
  <div class="route">
    <label>Transmitter<select id="tx"></select></label><span class="arrow" aria-hidden="true">→</span>
    <label>Channel<select id="channel"></select></label><span class="arrow" aria-hidden="true">→</span>
    <label>Receiver<select id="rx"></select></label>
  </div>
  <p class="route-detail" id="routeDetail" aria-live="polite"></p>
</section>
<section class="panel trace-controls" aria-label="Capture controls">
  <div class="field"><label>IQ trace<select id="trace"></select></label></div>
  <div class="timeline"><label for="timeline">Capture timeline <span id="windowTime"></span></label>
    <input id="timeline" type="range" min="0" max="0" value="0" step="1" aria-describedby="captureHint">
    <p class="hint" id="captureHint"></p>
  </div>
</section>
<div class="layout">
  <div class="plots">
    <section class="panel plot"><div class="plot-head"><h2>Oscilloscope</h2><span class="legend"><span><b>●</b> I</span><span><b class="q">●</b> Q</span></span></div><canvas id="scope" role="img" aria-label="In-phase and quadrature waveforms"></canvas></section>
    <section class="panel plot"><div class="plot-head"><h2>Spectrum</h2><span class="tag">Hann · relative dB</span></div><canvas id="spectrum" role="img" aria-label="Baseband frequency spectrum"></canvas></section>
    <section class="panel plot"><div class="plot-head"><h2>Constellation</h2><span class="tag">I × Q</span></div><canvas id="constellation" role="img" aria-label="In-phase versus quadrature scatter plot"></canvas></section>
    <section class="panel plot"><div class="plot-head"><h2>Waterfall</h2><span class="tag">Hann · 60 dB range</span></div><canvas id="waterfall" role="img" aria-label="Spectrogram with time increasing downward"></canvas></section>
  </div>
  <aside class="side" aria-label="Measurements and radio details">
    <section class="panel"><h2>Window measurements</h2><dl class="metrics" id="measurements" aria-live="polite"></dl></section>
    <details class="panel" open><summary>Radio details</summary><dl class="metrics" id="radioDetails" aria-live="polite"></dl></details>
  </aside>
</div>
<p class="footer">FluxBench · Local RF simulation capture</p>
</main>
<script type="application/json" id="snapshot">/* SNAPSHOT */</script>
<script>
"use strict";
let world = JSON.parse(document.getElementById("snapshot").textContent);
const byId = id => document.getElementById(id);
const tx = byId("tx"), channel = byId("channel"), rx = byId("rx");
const traces = byId("trace"), timeline = byId("timeline");
const WINDOW = 512;
const MINT = "#55e8c2", BLUE = "#a4aaff", MUTED = "#9fafc3";
const number = (value, digits = 5) => Number.isFinite(value) ? Number(value.toPrecision(digits)).toString() : "—";
const units = (value, unit, digits) => Number.isFinite(value) ? number(value, digits) + " " + unit : "—";
function frequency(value) {
  if (Math.abs(value) >= 1e9) return units(value / 1e9, "GHz");
  if (Math.abs(value) >= 1e6) return units(value / 1e6, "MHz");
  if (Math.abs(value) >= 1e3) return units(value / 1e3, "kHz");
  return units(value, "Hz");
}
function time(value, digits = 5) {
  if (value !== 0 && Math.abs(value) < 1e-6) return units(value * 1e9, "ns", digits);
  if (value !== 0 && Math.abs(value) < 1e-3) return units(value * 1e6, "µs", digits);
  if (value !== 0 && Math.abs(value) < 1) return units(value * 1e3, "ms", digits);
  return units(value, "s", digits);
}
function showOptions(select, values, preferred = select.value) {
  select.replaceChildren();
  for (const [value, label] of values) select.add(new Option(label, value));
  select.disabled = !select.options.length;
  if (select.disabled) select.add(new Option("—", ""));
  if (values.some(([value]) => value === preferred)) select.value = preferred;
}
function row(list, label, value, clipping = false) {
  const entry = document.createElement("div");
  const term = document.createElement("dt");
  const detail = document.createElement("dd");
  term.className = "metric-label";
  term.textContent = label;
  detail.textContent = value;
  if (clipping) entry.className = "clipping";
  entry.append(term, detail);
  list.append(entry);
}
const links = world.links.map((link, index) => ({...link, index}));
const txOutput = name => name + " · TX output";
const rxOutput = name => name + " · RX output";
const pathTrace = link => link.tx + " → " + link.rx + " · path " + (link.index + 1);
const receiverNames = new Map(world.radios.map(radio => [rxOutput(radio.name), radio.name]));
const traceEnd = trace => trace.start + (trace.offset + trace.i.length) / trace.sample_rate;
const defaultTrace = world.traces.reduce((last, trace, index) => {
  if (!receiverNames.has(trace.name) || !trace.i.length) return last;
  return last < 0 || traceEnd(trace) >= traceEnd(world.traces[last]) ? index : last;
}, -1);
const defaultRx = defaultTrace < 0 ? undefined : receiverNames.get(world.traces[defaultTrace].name);
const defaultLink = links.find(link => link.rx === defaultRx);

function showRoute(preferredRx = rx.value) {
  const candidates = links.filter(link => link.tx === tx.value);
  const receivers = [...new Set(candidates.map(link => link.rx))];
  showOptions(rx, receivers.map(name => [name, name]), preferredRx);
  const paths = candidates.filter(link => link.rx === rx.value);
  showOptions(channel, paths.map(link => [
    String(link.index), paths.length > 1 ? link.channel + " · path " + (link.index + 1) : link.channel,
  ]));
  const names = new Set([tx.value, rx.value].filter(Boolean));
  const radios = world.radios.filter(radio => names.has(radio.name));
  const details = byId("radioDetails");
  details.replaceChildren();
  for (const radio of radios) {
    row(details, radio.name, radio.model);
    row(details, "Center frequency", frequency(radio.frequency));
    row(details, "Sample rate", frequency(radio.sample_rate));
    row(details, "Gain", units(radio.gain, "dB"));
    for (const [key, value] of Object.entries(radio.stats)) {
      const reading = value === null ? "—" : typeof value === "number" ? number(value) : JSON.stringify(value);
      row(details, key.replace(/_/g, " "), reading, key.endsWith("_clipped") && value > 0);
    }
  }
  if (!radios.length) row(details, "Configuration", "No radio selected");
  const link = channel.disabled ? undefined : links[Number(channel.value)];
  byId("routeDetail").textContent = link
    ? [link.tx, link.channel, link.rx].join(" → ")
    : "No RF links available for this radio.";
  return link;
}
function selectTrace(name) {
  const index = world.traces.findIndex(trace => trace.name === name && trace.i.length);
  if (index >= 0) {
    traces.value = String(index);
    pickTrace();
  }
}
byId("seed").textContent = "Seed " + world.seed;
byId("worldTime").textContent = "World t " + time(world.time);
byId("topologyCount").textContent = world.radios.length + " radios · " + world.links.length + " links";
const transmitters = [...new Set([...links.map(link => link.tx), ...world.radios.map(radio => radio.name)])];
showOptions(tx, transmitters.map(name => [name, name]), defaultLink?.tx ?? defaultRx);
showRoute(defaultRx);
tx.addEventListener("change", () => {
  showRoute();
  selectTrace(txOutput(tx.value));
});
channel.addEventListener("change", () => {
  const link = showRoute();
  if (link) selectTrace(pathTrace(link));
});
rx.addEventListener("change", () => {
  showRoute();
  selectTrace(rxOutput(rx.value));
});
if (!world.traces.length) {
  traces.add(new Option("No IQ captures", ""));
  traces.disabled = true;
} else {
  for (const [index, trace] of world.traces.entries()) traces.add(new Option(trace.name, index));
  if (defaultTrace >= 0) traces.value = String(defaultTrace);
}
function frame(id, xLabel, yLabel, square = false) {
  const canvas = byId(id);
  const W = canvas.clientWidth, H = canvas.clientHeight;
  const scale = window.devicePixelRatio || 1;
  canvas.width = Math.round(W * scale);
  canvas.height = Math.round(H * scale);
  const ctx = canvas.getContext("2d");
  ctx.scale(scale, scale);
  const w = Math.max(1, square ? Math.min(W - 116, H - 53) : W - 116);
  const h = Math.max(1, square ? w : H - 53);
  const x = square ? Math.round((W - w) / 2) + 16 : 76;
  const y = 12;
  ctx.font = "10px ui-monospace, monospace";
  ctx.fillStyle = MUTED;
  ctx.textAlign = "center";
  ctx.fillText(xLabel, x + w / 2, H - 5);
  ctx.save();
  ctx.translate(11, y + h / 2);
  ctx.rotate(-Math.PI / 2);
  ctx.fillText(yLabel, 0, 0);
  ctx.restore();
  return {ctx, x, y, w, h};
}
function axes({ctx, x, y, w, h}, horizontal, vertical) {
  for (let tick = 0; tick <= 4; tick++) {
    const fraction = tick / 4;
    const px = x + w * fraction, py = y + h * fraction;
    ctx.strokeStyle = tick % 2 ? "#213043" : "#33455b";
    ctx.beginPath();
    ctx.moveTo(px, y);
    ctx.lineTo(px, y + h);
    ctx.moveTo(x, py);
    ctx.lineTo(x + w, py);
    ctx.stroke();
    ctx.fillStyle = MUTED;
    ctx.textAlign = "center";
    ctx.fillText(horizontal(fraction), px, y + h + 14, w / 4 - 3);
    ctx.textAlign = "right";
    ctx.fillText(vertical(fraction), x - 5, py + 3, x - 24);
  }
}
function line({ctx, x, y, w, h}, data, minimum, maximum, color) {
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.35;
  ctx.beginPath();
  for (const [index, value] of data.entries()) {
    const px = x + w * index / Math.max(1, data.length - 1);
    const py = y + h * (1 - (value - minimum) / (maximum - minimum));
    if (index === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.stroke();
}
function fft(iqI, iqQ, start, size, count) {
  const re = new Float64Array(size), im = new Float64Array(size);
  let weight = 0;
  for (let index = 0, reversed = 0; index < size; index++) {
    if (index < count) {
      const window = count > 2 ? .5 - .5 * Math.cos(2 * Math.PI * index / (count - 1)) : 1;
      weight += window;
      re[reversed] = window * iqI[start + index];
      im[reversed] = window * iqQ[start + index];
    }
    let bit = size >> 1;
    while (bit && (reversed & bit)) {
      reversed ^= bit;
      bit >>= 1;
    }
    reversed ^= bit;
  }
  for (let block = 2; block <= size; block *= 2) {
    for (let phase = 0; phase < block / 2; phase++) {
      const angle = -2 * Math.PI * phase / block, r = Math.cos(angle), q = Math.sin(angle);
      for (let left = phase; left < size; left += block) {
        const right = left + block / 2;
        const real = r * re[right] - q * im[right];
        const imag = r * im[right] + q * re[right];
        re[right] = re[left] - real;
        im[right] = im[left] - imag;
        re[left] += real;
        im[left] += imag;
      }
    }
  }
  return Array.from({length: size}, (_, index) => {
    const shifted = (index + (size >> 1)) % size;
    return 20 * Math.log10(Math.max(1e-15, Math.hypot(re[shifted], im[shifted]) / weight));
  });
}
function clearPlots(message) {
  for (const id of ["scope", "spectrum", "constellation", "waterfall"]) {
    const {ctx, x, y, w, h} = frame(id, "", "");
    ctx.fillStyle = MUTED;
    ctx.textAlign = "center";
    ctx.fillText(message, x + w / 2, y + h / 2);
  }
}
function captureTime(trace, index) {
  return trace.start + (trace.offset + index) / trace.sample_rate;
}
function draw() {
  const metrics = byId("measurements");
  metrics.replaceChildren();
  const trace = world.traces[Number(traces.value)];
  if (!trace || !trace.i.length) {
    byId("windowTime").textContent = "—";
    row(metrics, "Samples", "0");
    clearPlots("No IQ samples available");
    return;
  }
  const start = Number(timeline.value);
  const iqI = trace.i.slice(start, start + WINDOW);
  const iqQ = trace.q.slice(start, start + WINDOW);
  const count = iqI.length, first = captureTime(trace, start);
  const duration = (count - 1) / trace.sample_rate;
  const end = first + duration;
  byId("windowTime").textContent = time(first, 8) + " to " + time(end, 8);
  timeline.setAttribute("aria-valuetext", byId("windowTime").textContent);
  row(metrics, "Samples", String(count));
  row(metrics, "Sample rate", frequency(trace.sample_rate));
  row(metrics, "Start", time(first, 8));
  row(metrics, "End", time(end, 8));
  if (iqI.includes(null) || iqQ.includes(null)) {
    row(metrics, "Status", "Invalid IQ");
    clearPlots("Window contains non-finite IQ");
    return;
  }
  const amplitude = iqI.map((value, index) => Math.hypot(value, iqQ[index]));
  const peak = Math.max(...amplitude);
  const rms = peak > 0
    ? peak * Math.sqrt(amplitude.reduce((sum, value) => sum + (value / peak) ** 2, 0) / count)
    : 0;
  row(metrics, "RMS magnitude", units(rms, trace.unit));
  row(metrics, "Peak magnitude", units(peak, trace.unit));
  if (trace.unit === "√mW" || trace.unit === "FS") {
    const level = rms ? number(20 * Math.log10(rms)) : "−∞";
    const rfPower = trace.unit === "√mW";
    row(metrics, rfPower ? "Mean RF power" : "RMS level", level + (rfPower ? " dBm" : " dBFS"));
  }
  row(metrics, "Crest factor", rms ? units(20 * Math.log10(peak / rms), "dB") : "—");
  const limit = peak > 0 ? peak : 1;
  const ampTicks = fraction => number(limit * (1 - 2 * fraction));
  const freqTicks = fraction => frequency((fraction - .5) * trace.sample_rate);
  const scope = frame("scope", "Time from window start", "Amplitude (" + trace.unit + ")");
  axes(scope, fraction => time(duration * fraction), ampTicks);
  line(scope, iqI, -limit, limit, MINT);
  line(scope, iqQ, -limit, limit, BLUE);
  const scatter = frame("constellation", "I (" + trace.unit + ")", "Q (" + trace.unit + ")", true);
  axes(scatter, fraction => ampTicks(1 - fraction), ampTicks);
  scatter.ctx.fillStyle = "rgba(85,232,194,.72)";
  for (const [index, value] of iqI.entries()) {
    const px = scatter.x + scatter.w * (.5 + .5 * value / limit);
    const py = scatter.y + scatter.h * (.5 - .5 * iqQ[index] / limit);
    scatter.ctx.beginPath();
    scatter.ctx.arc(px, py, 2, 0, Math.PI * 2);
    scatter.ctx.fill();
  }
  const bins = fft(iqI, iqQ, 0, WINDOW, count);
  const strongest = Math.max(...bins);
  const peakBin = bins.indexOf(strongest);
  row(metrics, "Peak FFT bin", peak ? freqTicks(peakBin / WINDOW) : "—");
  const spectrum = frame("spectrum", "Baseband offset", "Relative dB");
  axes(spectrum, freqTicks, fraction => number(-80 * fraction));
  line(spectrum, [...bins.map(value => Math.max(-80, value - strongest)), Math.max(-80, bins[0] - strongest)], -80, 0, MINT);

  const waterfall = frame("waterfall", "Baseband offset", "Time from window start");
  const fftSize = 128;
  const segment = Math.min(fftSize, count);
  const totalRows = Math.max(1, Math.ceil((count - segment) / 16) + 1);
  const rows = Array.from({length: totalRows}, (_, index) =>
    fft(iqI, iqQ, Math.min(index * 16, count - segment), fftSize, segment)
  );
  const reference = Math.max(...rows.map(values => Math.max(...values)));
  const {ctx, x, y, w, h} = waterfall;
  const cellW = w / fftSize, cellH = h / rows.length;
  for (const [index, values] of rows.entries()) {
    for (const [bin, value] of values.entries()) {
      const level = peak ? Math.max(0, 1 + (value - reference) / 60) : 0;
      const r = Math.round(14 + 170 * level ** 3);
      const g = Math.round(24 + 211 * level);
      const b = Math.round(44 + 125 * level + 52 * Math.sin(Math.PI * level));
      ctx.fillStyle = "rgb(" + [r, g, b].join(",") + ")";
      ctx.fillRect(x + bin * cellW, y + index * cellH, Math.ceil(cellW), Math.ceil(cellH));
    }
  }
  axes(waterfall, freqTicks, fraction => time(duration * fraction));
}
function pickTrace() {
  const trace = world.traces[Number(traces.value)];
  timeline.max = trace ? Math.max(0, trace.i.length - WINDOW) : 0;
  timeline.value = 0;
  timeline.disabled = Number(timeline.max) === 0;
  byId("captureHint").textContent = !trace ? "Capture a radio or channel to inspect IQ samples."
    : trace.offset ? "Showing the last " + trace.i.length + " of " + trace.sample_count + " samples."
    : trace.i.length + " samples captured.";
  draw();
}
traces.addEventListener("change", pickTrace);
timeline.addEventListener("input", draw);
window.addEventListener("resize", draw);
pickTrace();
/* LIVE */
</script>
</body>
</html>
"""

# A live session has fixed wiring. Only complete frames produced by update()
# are published, so the HTTP thread never touches the running simulation.
_LIVE = """
const mode = byId("mode");
mode.textContent = "Live";
let revision = "";
async function refresh() {
  try {
    const response = await fetch("capture", {headers: {"If-None-Match": revision}});
    if (response.status !== 304) {
      if (!response.ok) throw new Error();
      const next = await response.json();
      const chosen = world.traces[Number(traces.value)]?.name;
      world = next;
      revision = response.headers.get("ETag");
      byId("worldTime").textContent = "World t " + time(world.time);
      const path = showRoute();
      const target = chosen ?? (path && rxOutput(path.rx));
      const selected = world.traces.findIndex(trace => trace.name === target);
      showOptions(traces, world.traces.map((trace, i) => [String(i), trace.name]), String(selected));
      pickTrace();
      timeline.value = timeline.max;
      draw();
    }
    setTimeout(refresh, 250);
  } catch {
    mode.textContent = "Session ended";
  }
}
refresh();
"""


class _Monitor:
    def __init__(self, world):
        self._world = world
        self._revision = 0
        self._links = world.inspect()["links"]
        self.update()

    def update(self):
        snapshot = self._world.inspect()
        if snapshot["links"] != self._links:
            raise RuntimeError("Start a new inspector after changing the wiring")
        self._revision += 1
        self.frame = (f'"{self._revision}"', _payload(snapshot).encode())


@contextmanager
def monitor(world):
    """Serve the latest published frame for the lifetime of a with block."""
    from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
    from secrets import token_urlsafe
    from threading import Thread

    session = _Monitor(world)
    route = "/" + token_urlsafe(24) + "/"

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass  # Keep the private path out of logs.

        def do_GET(self):
            if self.headers.get("Host") != host or self.path not in (route, route + "capture"):
                self.send_error(404)
                return
            revision, payload = session.frame
            if self.path == route:
                kind = "text/html"
                body = _HTML.replace("/* LIVE */", _LIVE).replace("/* SNAPSHOT */", payload.decode()).encode()
            else:
                if self.headers.get("If-None-Match") == revision:
                    self.send_response(304)
                    self.end_headers()
                    return
                kind, body = "application/json", payload
            self.send_response(200)
            self.send_header("Content-Type", kind + "; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.send_header("Referrer-Policy", "no-referrer")
            self.send_header("ETag", revision)
            self.end_headers()
            self.wfile.write(body)

    with ThreadingHTTPServer(("127.0.0.1", 0), Handler) as server:
        host = f"127.0.0.1:{server.server_port}"
        session.url = "http://" + host + route
        thread = Thread(target=server.serve_forever, args=(0.05,), daemon=True)
        thread.start()
        try:
            yield session
        finally:
            server.shutdown()
            thread.join()
