import { componentLabel, customComponentName } from '../component-names.js';
import { catalog, pinInfo, rfCableModel } from '../data.js';
import { formatDbm, isMeasurementPointPresent, readMeasurement } from './measurement.js';

const samePoint = (a, b) => !!a && !!b && a.kind === b.kind && (a.kind === 'wire'
  ? a.wire === b.wire && a.fraction === b.fraction : a.id === b.id && a.pin === b.pin);
const text = (node, next) => { if (node.textContent !== next) node.textContent = next; };

/** Purely observational UI; selection and pinning are not project state. */
export function mountMeasurements({ panel, readouts, target, position, positionRow, positionValue, onChange, onMeasure, onEditCable }) {
  const title = panel.querySelector('#measurementLabel');
  const currentValue = panel.querySelector('#measurementCurrent');
  const pin = panel.querySelector('#measurementPin');
  const pinnedRow = panel.querySelector('#measurementPinned');
  const baselineLabel = panel.querySelector('#measurementBaselineLabel');
  const baselineValue = panel.querySelector('#measurementBaseline');
  const delta = panel.querySelector('#measurementDelta');
  const cableDetails = panel.querySelector('#measurementCable');
  const cableModelButton = panel.querySelector('#measurementCableModel');
  const badgeNodes = new Map();
  let current = null, baseline = null, frame, targets = [], targetSignature = '', selectedTargetValue = '';

  const endpointName = (id, name, compact = false) => {
    const index = frame.state.parts.findIndex(p => p.id === id);
    if (index < 0) return name;
    const part = frame.state.parts[index];
    const compactName = {usrp:'USRP',rfFilter:'Bandpass',amp:'Amplifier',arduino:'Uno'}[part.type];
    return `${componentLabel(part, frame.state.parts, (compact && compactName) || catalog[part.type].name)} · ${name}`;
  };

  function label(point, compact = false) {
    if (point.kind === 'pin') return endpointName(point.id, point.pin, compact);
    const {from, to} = point.wire;
    return `${endpointName(...from, compact)} → ${endpointName(...to, compact)}`;
  }

  function rfWire(point) {
    if (point?.kind !== 'wire' || !isMeasurementPointPresent(frame.state, point)) return false;
    const [id, pin] = point.wire.from;
    const source = frame.state.parts.find(p => p.id === id);
    return !!source && pinInfo(source.type, pin).domain === 'rf';
  }

  const isSameTarget = (a, b) => a && b && (a.kind === 'wire' && b.kind === 'wire'
    ? a.wire === b.wire : samePoint(a, b));

  function updateTargets() {
    // Rebuild only when the project graph changes, not on the simulation tick.
    const {state} = frame;
    const signature = JSON.stringify([state.parts.map(p => [p.id, p.type, customComponentName(p)]), state.wires.map(w => [w.from, w.to])]);
    const changed = signature !== targetSignature || state.wires.some((wire, i) => targets[i]?.wire !== wire);
    if (changed) {
      targetSignature = signature;
      targets = [
        ...state.wires.map(wire => ({ kind: 'wire', wire, fraction: .5 })),
        ...state.parts.flatMap(p => (catalog[p.type]?.pins ?? [])
          .filter(name => ['rf', 'gpio'].includes(pinInfo(p.type, name).domain))
          .map(name => ({ kind: 'pin', id: p.id, pin: name }))),
      ];
      const first = new Option('Choose a wire or pin', '');
      target.replaceChildren(first, ...targets.map((point, index) => new Option(label(point), String(index))));
      target.disabled = !targets.length;
    }
    const selected = targets.findIndex(point => isSameTarget(point, current));
    const value = selected < 0 ? '' : String(selected);
    if (changed || value !== selectedTargetValue) target.value = selectedTargetValue = value;
  }

  function render() {
    if (!frame) return;
    updateTargets();
    panel.hidden = !current;
    const cable = rfWire(current);
    const model = cable ? rfCableModel(current.wire) : null;
    positionRow.hidden = !model;
    cableDetails.hidden = cableModelButton.hidden = !cable;
    if (!current) return;
    if (cable) {
      text(cableModelButton, model ? 'Edit cable model' : 'Add cable model');
      if (model) {
        const distance = `${(current.fraction * model.lengthM).toFixed(2)} / ${model.lengthM.toFixed(2)} m`;
        const loss = `${(current.fraction * model.lossDb).toFixed(2)} / ${model.lossDb.toFixed(2)} dB loss`;
        text(cableDetails, `${distance} from source · ${loss}`);
        const percent = Math.round(current.fraction * 100);
        if (position.valueAsNumber !== percent) position.value = String(percent);
        position.setAttribute('aria-valuetext', distance + ' from source');
        text(positionValue, distance);
      } else text(cableDetails, 'Ideal connection · 0 dB loss');
    }
    const now = readMeasurement(frame.state, frame.result, frame.outputs, frame.running, current);
    text(title, label(current, true));
    text(currentValue, now.text);
    currentValue.dataset.status = now.status;
    text(pin, baseline ? 'Unpin' : 'Pin');
    pin.setAttribute('aria-pressed', String(!!baseline));
    pin.disabled = !baseline && ['removed','unsupported'].includes(now.status);
    pinnedRow.hidden = !baseline;
    // Keep an invalidated current visible as an explanation, but do not
    // show its marker or previous value. The comparison remains live.
    if (baseline) {
      const reading = readMeasurement(frame.state, frame.result, frame.outputs, frame.running, baseline);
      const pinnedModel = rfWire(baseline) ? rfCableModel(baseline.wire) : null;
      const pinnedDistance = pinnedModel ? ` · ${(baseline.fraction * pinnedModel.lengthM).toFixed(2)} m` : '';
      text(baselineLabel, label(baseline, true) + pinnedDistance);
      text(baselineValue, reading.text);
      baselineValue.dataset.status = reading.status;
      delta.hidden = now.status !== 'rf' || reading.status !== 'rf';
      if (!delta.hidden) {
        const dB = now.value - reading.value;
        const rounded = Math.abs(dB) < .05 ? 0 : dB;
        text(delta, `Current − pinned: ${rounded > 0 ? '+' : ''}${rounded.toFixed(1)} dB`);
      }
    } else delta.hidden = true;
  }

  pin.addEventListener('click', () => {
    if (!current) return;
    baseline = baseline ? null : current;
    onChange();
  });
  panel.querySelector('#measurementClear').addEventListener('click', () => {
    clear();
    onChange();
  });
  cableModelButton.addEventListener('click', () => {
    if (rfWire(current)) onEditCable(current.wire);
  });
  position.addEventListener('input', () => {
    if (!positionRow.hidden && current?.kind === 'wire') {
      current = {...current, fraction: position.valueAsNumber / 100};
      onChange();
    }
  });
  target.addEventListener('change', () => {
    if (target.value !== '') onMeasure(targets[Number(target.value)]);
  });

  function clear() { current = baseline = null; }

  return {
    clear,
    current() { return current; },
    select(point) { current = point; },
    sample(next) { frame = next; render(); },
    points() {
      if (!frame) return [];
      const points = [];
      if (isMeasurementPointPresent(frame.state, baseline)) points.push({...baseline, pinned: true});
      if (!samePoint(current, baseline) && isMeasurementPointPresent(frame.state, current)) points.push(current);
      return points;
    },
    receivers(positions) {
      const desired = frame?.running ? positions : [];
      const ids = new Set(desired.map(({id}) => id));
      for (const [id, button] of badgeNodes) {
        if (!ids.has(id)) { button.remove(); badgeNodes.delete(id); }
      }
      const {clientWidth: width, clientHeight: height} = readouts;
      for (const {id, x, y, selectable} of desired) {
        let button = badgeNodes.get(id);
        if (!button) {
          button = document.createElement('button');
          button.type = 'button';
          button.dataset.rxId = id;
          button.addEventListener('click', () => onMeasure({ kind:'pin', id, pin:'RX' }));
          badgeNodes.set(id, button);
          readouts.append(button);
        }
        const value = frame.result.received[id];
        const shown = Number.isFinite(value) ? formatDbm(value) : 'No signal';
        text(button, `RX · ${shown}`);
        const accessibleName = `${endpointName(id, 'RX')} · ${shown}`;
        if (button.getAttribute('aria-label') !== accessibleName) button.setAttribute('aria-label', accessibleName);
        // Keep a fully visible badge beside a visible receiver; do not
        // float unrelated values on the viewport when panned offscreen.
        button.disabled = !selectable;
        button.hidden = x < 0 || x > width || y < 0 || y > height;
        const edge = Math.min(button.offsetWidth / 2 + 3, width / 2);
        button.style.left = `${Math.max(edge, Math.min(width - edge, x))}px`;
        button.style.top = `${Math.max(31, y)}px`;
      }
    },
  };
}
