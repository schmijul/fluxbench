import { coupon, importCoupon, sampleCoupon } from './physics-coupon.mjs';
import { fmt, chart } from './physics-plot.mjs';
import { runJob } from './jobs.mjs';

export function fullwaveTouchstone(result) {
  return (
    '! Fluxbench 3D FDTD · openEMS ' +
    result.version +
    ' · 50 ohm lumped ports\n' +
    '! Max mesh delta ' +
    result.checks.delta +
    ' · peak power ratio ' +
    result.checks.peakPower +
    '\n# Hz S RI R 50\n' +
    result.sweep.map((row) => row.join(' ')).join('\n') +
    '\n'
  );
}
function preview(board) {
  const {
    size: [w, h],
    tracks,
    ports,
    vias,
  } = coupon(board);
  const r = Math.max(w, h) / 42;
  const rect = ([a, b, u, v]) => `<rect x="${a}" y="${b}" width="${u - a}" height="${v - b}" />`;
  const circle = ([x, y], radius) => `<circle cx="${x}" cy="${y}" r="${radius}"/>`;
  return `<svg role="img" aria-label="Coupon layout with 50 ohm ports 1 and 2" viewBox="0 0 ${w} ${h}" width="100%" height="220">
 <rect width="${w}" height="${h}" fill="#193e4d" rx="${r / 2}"/>
 <g fill="#f3bd75">${tracks.map((t) => rect(t.rect)).join('')}</g>
 <g fill="white">${vias.map((v) => circle(v.at, v.size / 2)).join('')}</g>
 ${ports
   .map(
     ({ x, y }, i) => `<g fill="#826bf5">${circle([x, y], 1.7 * r)}</g>
 <text x="${x}" y="${y}" fill="white" dominant-baseline="central" text-anchor="middle" font-size="${2 * r}">${i + 1}</text>`,
   )
   .join('')}</svg>`;
}
const db = (r, i) => 20 * Math.log10(Math.max(1e-8, Math.hypot(r, i)));
export function mountFullWave(view, c, api) {
  view.innerHTML = `
 <article class="card stack">
  <h2>Full-wave response</h2>
  <div data-layout></div><p data-info></p>
  <p class="error" role="alert" hidden></p>
  <section class="stack" hidden>
   <div class="ph-metrics"></div>
   <div class="row ph-title"><h3>Two-port response</h3><span><span>S₁₁</span><span>S₂₁</span></span></div>
   <canvas aria-label="Full-wave S11 and S21 response"></canvas><div class="ph-readout"></div>
   <p data-checks></p>
   <div class="row"><button data-transfer>Use in Network analyzer</button>
    <button data-export>Touchstone</button><button data-report>Save run</button></div>
   <p class="muted">Using this result replaces the current network. Choose the network path in Signal to evaluate OFDM.</p>
  </section>
  <p class="muted">Ideal bottom plane and thin perfect conductors. Square ground posts represent vias. The substrate extends to absorbing side walls. Conductivity is fixed at the centre frequency.</p>
 </article>
 <aside class="card stack">
  <label class="field">Centre · MHz<input type="number" step="any" min="800" max="6000" required></label>
  <button data-board>Import KiCad coupon…</button><input type="file" accept=".kicad_pcb" hidden>
  <button data-sample>Use reference coupon</button>
  <details><summary>Geometry requirements</summary>
   <p>Use a rectangular, two-layer coupon with a specified core, one horizontal or vertical top route, right-angle bends and optional ground vias. Remove pads and other copper. Port 1 starts at the first open endpoint in file order unless PORT_1 and PORT_2 labels mark the ends. A rectangular GND zone on B.Cu may follow the board outline.</p>
  </details>
  <label class="row"><input type="checkbox">Verify ports and solid return plane</label>
  <button class="primary" data-run disabled>Run openEMS</button><p class="muted" role="status">Requires Fluxbench Local and openEMS. Four solves check both port directions at two mesh densities.</p>
 </aside>`;
  const $ = (s) => view.querySelector(s),
    frequency = $('[type=number]'),
    review = $('[type=checkbox]'),
    run = $('[data-run]'),
    section = $('section'),
    message = $('[role=status]'),
    error = $('[role=alert]');
  let job = null,
    result = null,
    disposed = false;
  frequency.value = c.fieldMHz;
  function cancel() {
    job?.abort();
    job = null;
    run.textContent = 'Run openEMS';
    run.disabled = !review.checked || !frequency.checkValidity();
  }
  function draw() {
    if (!result || !section.offsetWidth) return;
    chart(
      $('canvas'),
      $('.ph-readout'),
      result.sweep.map(([f, a, b, p, q]) => [f / 1e6, db(a, b), db(p, q)]),
      'MHz',
      ['S₁₁', 'S₂₁'],
      'dB',
    );
  }
  function fail(e) {
    error.textContent = e.message;
    error.hidden = false;
    api.status('Check settings');
  }
  function reset() {
    cancel();
    section.hidden = error.hidden = true;
    result = null;
    message.textContent =
      'Requires Fluxbench Local and openEMS. Four solves check both port directions at two mesh densities.';
    api.status('Review geometry');
  }
  function layout() {
    review.checked = false;
    reset();
    const b = c.coupon || sampleCoupon;
    $('[data-layout]').innerHTML = preview(b);
    $('[data-info]').textContent =
      b.size.join(' × ') +
      ' mm · ' +
      b.height +
      ' mm core · εᵣ ' +
      b.er +
      ' · tan δ ' +
      b.tangent +
      ' · ' +
      b.vias.length +
      ' ground vias · ' +
      (b.zone ? 'B.Cu GND zone' : 'Assumed B.Cu plane') +
      ' · ' +
      (b.markers ? 'Labelled ports' : 'Endpoint ports');
  }
  const picker = $('[type=file]');
  $('[data-board]').onclick = () => picker.click();
  picker.onchange = async () => {
    const file = picker.files[0];
    picker.value = '';
    if (!file) return;
    review.checked = false;
    reset();
    try {
      if (file.size > 2e6) throw Error('Use a KiCad coupon up to 2 MB.');
      const imported = importCoupon(await file.text());
      if (disposed) return;
      c.coupon = imported;
      layout();
      api.save(c);
    } catch (e) {
      if (!disposed) fail(e);
    }
  };
  $('[data-sample]').onclick = () => {
    c.coupon = null;
    layout();
    api.save(c);
  };
  frequency.oninput = reset;
  frequency.onchange = () => {
    if (frequency.checkValidity()) {
      c.fieldMHz = frequency.valueAsNumber;
      api.save(c);
    }
  };
  review.onchange = reset;
  run.onclick = async () => {
    if (job) {
      cancel();
      message.textContent = 'Cancelled';
      api.status('Cancelled');
      return;
    }
    if (!review.checked || !frequency.reportValidity()) return;
    reset();
    const controller = (job = new AbortController());
    run.textContent = 'Cancel';
    api.status('Solving…');
    message.textContent = 'Starting local solver…';
    try {
      const r = await runJob(
        'openems',
        { board: c.coupon || sampleCoupon, frequencyMHz: frequency.valueAsNumber },
        {
          signal: controller.signal,
          onProgress: (state) => {
            if (job === controller)
              message.textContent = 'Mesh and port checks · ' + Math.floor(100 * state.progress) + '%';
          },
        },
      );
      if (job !== controller) return;
      const [, a, b, p, q] = r.sweep[50];
      $('.ph-metrics').innerHTML = [
        ['S₁₁', db(a, b), 'dB'],
        ['S₂₁', db(p, q), 'dB'],
        ['Mesh ΔS', r.checks.delta, ''],
        ['Peak power', 100 * r.checks.peakPower, '%'],
      ]
        .map(
          ([label, v, u]) =>
            '<div><span>' + label + '</span><strong>' + fmt(v) + ' <small>' + u + '</small></strong></div>',
        )
        .join('');
      $('[data-checks]').textContent =
        'openEMS ' +
        r.version +
        ' · ' +
        r.runs[0].cells +
        ' → ' +
        r.runs[2].cells +
        ' cells · reciprocity Δ ' +
        fmt(r.checks.reciprocity) +
        '. Simulated response at 50 Ω.';
      result = r;
      section.hidden = false;
      draw();
      message.textContent = 'Mesh, passivity and reciprocity checks passed.';
      api.status('Analysis complete');
    } catch (e) {
      if (job === controller) {
        fail(e);
        message.textContent = 'No new result.';
      }
    } finally {
      if (job === controller) cancel();
    }
  };
  $('[data-export]').onclick = () => api.download('coupon.s2p', fullwaveTouchstone(result));
  $('[data-report]').onclick = () =>
    api.download('coupon-run.json', JSON.stringify(result, null, 2), 'application/json');
  $('[data-transfer]').onclick = () => {
    const rows = result.sweep;
    api.saveNetwork({
      z0: 50,
      start: rows[0][0] / 1e6,
      stop: rows.at(-1)[0] / 1e6,
      count: rows.length,
      marker: result.frequencyMHz,
      stages: [{ type: 'file', name: 'coupon.s2p', data: fullwaveTouchstone(result) }],
    });
    location.hash = 'network';
  };
  const observer = new ResizeObserver(draw);
  const theme = new MutationObserver(draw);
  try {
    layout();
  } catch (e) {
    fail(e);
  }
  observer.observe(section);
  theme.observe(document.documentElement, { attributeFilter: ['data-theme'] });
  return () => {
    disposed = true;
    cancel();
    observer.disconnect();
    theme.disconnect();
    view.replaceChildren();
  };
}
