import { resolveDigitalEndpoint } from '../data.js';

// Logic observations mirror the first-hop preview, not voltage, current,
// full electrical nets, or the LED's grounded visual state.
export function readDigitalPin(state, outputs, id, pin) {
  const part = state?.parts?.find(p => p.id === id);
  let name = String(pin);
  if (/^\d+$/.test(name) && ['arduino', 'esp32'].includes(part?.type)) {
    name = (part.type === 'arduino' ? 'D' : 'GPIO') + name;
  }
  const { status } = resolveDigitalEndpoint(state, outputs, id, name);
  const detail = {
    unsupported: 'This pin is not a supported digital observation.',
    undriven: 'No modeled digital source is driving this pin.',
    conflict: 'Opposing modeled digital drives; no definite logic level.',
    high: 'Modeled digital HIGH.',
    low: 'Modeled digital LOW.',
  }[status];
  return { status, detail: part?.type === 'led' && name === 'A' && ['high', 'low'].includes(status)
    ? detail + ' LED illumination also requires a ground return.'
    : detail };
}
