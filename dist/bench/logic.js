import { catalog, readInput } from '../data.js';

/** Return an actual modeled output; absence is distinct from a driven LOW. */
export function readDigitalDrive(state, outputs, id, pin) {
  const part = state?.parts?.find(p => p.id === id);
  if (!part || !catalog[part.type]?.pins.includes(pin)) return undefined;
  if (part.type === 'button' && pin === 'OUT') return readInput(state, id, pin);
  const supported = (part.type === 'arduino' && /^D\d+$/.test(pin))
    || (part.type === 'esp32' && /^GPIO\d+$/.test(pin))
    || (part.type === 'fpga' && /^GPIO_OUT[0-7]$/.test(pin));
  if (!supported) return undefined;
  const values = outputs?.[id];
  const numeric = /^(?:D|GPIO)(\d+)$/.exec(pin)?.[1];
  for (const key of [pin, numeric]) {
    const value = key === undefined ? undefined : values?.[key];
    if (typeof value === 'boolean' || Number.isFinite(value)) return value;
  }
  return undefined;
}

// Logic observations mirror the small virtual model, not voltages, current,
// electrical net solving, contention, or the LED's grounded visual state.
export function readDigitalPin(state, outputs, id, pin) {
  const part = state?.parts?.find(p => p.id === id);
  const unsupported = { status: 'unsupported', detail: 'This pin is not a supported digital observation.' };
  if (!part) return unsupported;
  let name = String(pin);
  if (/^\d+$/.test(name) && ['arduino', 'esp32'].includes(part.type)) name = (part.type === 'arduino' ? 'D' : 'GPIO') + name;
  const result = (value, detail) => ({ status: value ? 'high' : 'low', detail });
  const absent = { status: 'undriven', detail: 'No modeled digital source is driving this pin.' };
  const wires = state?.wires || [];
  const joins = (w, a, ap, b, bp) => (w?.from?.[0] === a && w.from[1] === ap && w?.to?.[0] === b && w.to[1] === bp) || (w?.to?.[0] === a && w.to[1] === ap && w?.from?.[0] === b && w.from[1] === bp);
  const direct = (p, n) => {
    const values = outputs?.[p.id];
    if (typeof values === 'number' || typeof values === 'boolean') return values;
    if (!values || typeof values !== 'object') return undefined;
    const numeric = /^(?:D|GPIO)(\d+)$/.exec(n)?.[1];
    for (const key of [n, numeric]) if (key !== undefined && (typeof values[key] === 'number' || typeof values[key] === 'boolean')) return values[key];
  };
  if (part.type === 'button' && name === 'OUT') return result(readInput(state, id, name), 'Virtual button output; HIGH while pressed.');
  if (['arduino', 'esp32'].includes(part.type) && catalog[part.type].pins.includes(name) && /^(D\d+|A\d+|GPIO\d+)$/.test(name)) {
    const value = direct(part, name);
    if (value !== undefined) return result(value, 'Controller digital output.');
    if (state.parts.some(b => b.type === 'button' && wires.some(w => joins(w, id, name, b.id, 'OUT')))) return result(readInput(state, id, name), 'Virtual button input as read by the sketch.');
    return absent;
  }
  if (part.type === 'led' && name === 'A') {
    // solve() recognizes directed controller-to-anode wires; it also requires ground to light.
    for (const wire of wires.filter(w => w?.to?.[0] === id && w.to[1] === 'A')) {
      const source = state.parts.find(p => p.id === wire.from?.[0]);
      if (!source || !['arduino', 'esp32', 'fpga'].includes(source.type)) continue;
      const value = direct(source, wire.from[1]);
      if (value !== undefined) return result(value, 'Driven anode logic only; LED illumination additionally depends on the solver and ground.');
    }
    return absent;
  }
  if (part.type === 'fpga' && /^GPIO_OUT[0-7]$/.test(name)) {
    const value = direct(part, name);
    return value === undefined ? absent : result(value, 'FPGA digital output.');
  }
  return unsupported;
}
