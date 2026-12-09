import { componentLabel } from '../component-names.js';
import { catalog } from '../data.js';
import { readDigitalPin } from './logic.js';

/** Mount accessible wiring and logical probe controls into the supplied container. */
export function mountBenchControls(root, { onConnect, onButton, liveInputsHost, onReading }) {
  root.classList.add('bench-tools');
  const el = (tag, text, attrs = {}) => {
    const node = document.createElement(tag);
    if (text != null) node.textContent = text;
    for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
    return node;
  };
  const title = el('h3', 'Bench Tools');
  const description = el('p', 'Connect any component pins and inspect modeled digital logic.');
  const grid = el('div', null, { class: 'bench-controls-grid' });
  const makeSelect = (id, label) => {
    const wrapper = el('label', label, { for: id });
    const select = el('select', null, { id });
    wrapper.append(select); grid.append(wrapper); return select;
  };
  const from = makeSelect('benchFrom', 'From pin');
  const to = makeSelect('benchTo', 'To pin');
  const connect = el('button', 'Connect pins', { id: 'benchConnect', type: 'button' });
  const wireStatus = el('p', '', { id: 'benchWireStatus', role: 'status', 'aria-live': 'polite' });
  const probe = makeSelect('benchProbe', 'Digital probe endpoint');
  const reading = el('p', 'Logical state: not sampled', { id: 'benchProbeReading', role: 'status', 'aria-live': 'polite' });
  const traceLabel = el('p', 'Logical trace (sampled about every 100 ms; oldest → newest; not voltage)', { class: 'bench-trace-label' });
  const trace = el('div', 'No samples yet', { class: 'bench-trace', 'aria-label': 'Logical trace: no samples yet' });
  const buttonsHeading = el('h4', 'Virtual push buttons');
  const buttonHelp = el('p', 'Toggle a modeled button while the simulation is running. Digital preview only; not included in FPGA capture.');
  const buttons = el('div', null, { class: 'bench-buttons' });
  root.replaceChildren(title, description, grid, connect, wireStatus, reading, traceLabel, trace);
  if (liveInputsHost) liveInputsHost.replaceChildren(buttons);
  else root.append(buttonsHeading, buttonHelp, buttons);
  let structure = '', endpointIds = '', buttonStructure = '', currentState = null, isRunning = false, currentOutputs = null, samples = [], lastSampleTime;
  const endpoint = select => { try { const parsed = JSON.parse(select.value); return Array.isArray(parsed) && parsed.length === 2 ? parsed : null; } catch { return null; } };
  const setReading = message => {
    if (reading.textContent !== message) reading.textContent = message;
    onReading?.(endpoint(probe)?.[1], message.replace('Logical state: ', ''));
  };
  const buttonPressed = id => readDigitalPin(currentState, currentOutputs, id, 'OUT').status === 'high';
  const clearTrace = () => { samples = []; lastSampleTime = undefined; showTrace(); };
  const showTrace = () => {
    trace.textContent = samples.length ? samples.map(s => ({ high: '▔', low: '▁', undriven: '·', unsupported: '?' }[s] || '?')).join('') : 'No samples yet';
    trace.setAttribute('aria-label', samples.length ? 'Logical trace, oldest to newest: ' + samples.join(', ') : 'Logical trace: no samples yet');
  };
  function update(state) {
    currentState = state;
    const parts = Array.isArray(state?.parts) ? state.parts : [];
    const endpoints = parts.flatMap(part => (catalog[part.type]?.pins || []).map(pin => ({ value: JSON.stringify([part.id, pin]), label: `${componentLabel(part, parts)} (${part.id}) · ${pin}` })));
    const key = JSON.stringify(endpoints);
    if (key !== structure) {
      structure = key;
      for (const select of [from, to, probe]) {
        const previous = select.value;
        select.replaceChildren(el('option', endpoints.length ? 'Select a pin' : 'No pins available', { value: '' }), ...endpoints.map(item => el('option', item.label, { value: item.value })));
        if (endpoints.some(item => item.value === previous)) select.value = previous;
      }
      const ids = JSON.stringify(endpoints.map(item => item.value));
      if (ids !== endpointIds) {
        endpointIds = ids;
        clearTrace();
        setReading('Logical state: not sampled');
      }
    }
    const buttonParts = parts.filter(part => part.type === 'button');
    if (liveInputsHost) liveInputsHost.hidden = buttonParts.length === 0;
    const bkey = JSON.stringify(buttonParts.map(part => [part.id, parts.indexOf(part)]));
    if (bkey !== buttonStructure) {
      buttonStructure = bkey;
      buttons.replaceChildren(...buttonParts.map(part => {
        const button = el('button', '', { type: 'button', 'data-bench-button-id': part.id });
        button.addEventListener('click', () => {
          if (!isRunning) return;
          onButton(part.id, !buttonPressed(part.id));
        });
        return button;
      }));
      if (!buttonParts.length) buttons.append(el('p', 'No push buttons on this bench.'));
    }
    refreshButtons();
  }
  function refreshButtons() {
    for (const button of buttons.querySelectorAll('button[data-bench-button-id]')) {
      const id = button.getAttribute('data-bench-button-id');
      const pressed = buttonPressed(id);
      const fallback = buttons.children.length === 1 ? 'Push button' : `Push button ${Array.from(buttons.children).indexOf(button) + 1}`;
      const parts = currentState?.parts ?? [];
      const part = parts.find(p => p.id === id);
      const name = part ? componentLabel(part, parts, fallback, false) : fallback;
      const label = `${name}: ${pressed ? 'pressed' : 'released'}`;
      if (button.textContent !== label) button.textContent = label;
      if (button.getAttribute('aria-pressed') !== String(pressed)) button.setAttribute('aria-pressed', String(pressed));
      if (button.disabled === isRunning) button.disabled = !isRunning;
    }
  }
  connect.addEventListener('click', () => {
    const a = endpoint(from), b = endpoint(to);
    if (!a || !b) { wireStatus.textContent = 'Choose both pins first.'; return; }
    const error = onConnect(a, b);
    wireStatus.textContent = error || 'Pins connected.';
  });
  probe.addEventListener('change', () => { clearTrace(); setReading('Logical state: not sampled'); });
  function sample({ state, outputs, running, timeMs }) {
    isRunning = !!running;
    currentState = state || currentState;
    currentOutputs = outputs;
    refreshButtons();
    const selected = endpoint(probe);
    if (!selected) { setReading('Logical state: select a probe endpoint'); return; }
    if (!isRunning) { setReading('Logical state: simulation stopped'); return; }
    const value = readDigitalPin(state || currentState, outputs, selected[0], selected[1]);
    const status = ['high', 'low', 'undriven', 'unsupported'].includes(value?.status) ? value.status : 'unsupported';
    setReading(`Logical state: ${status.toUpperCase()}`);
    if (samples.length && Number.isFinite(timeMs) && timeMs === lastSampleTime) {
      if (samples.at(-1) === status) return;
      samples[samples.length - 1] = status;
    } else {
      samples.push(status); if (samples.length > 40) samples.shift();
    }
    lastSampleTime = timeMs; showTrace();
  }
  function reset() {
    isRunning = false; currentOutputs = null; clearTrace(); refreshButtons();
    wireStatus.textContent = ''; setReading('Logical state: not sampled');
  }
  update(null);
  return { update, sample, reset };
}
