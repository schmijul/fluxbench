import { catalog, pinInfo, readDigitalDrive, resolveDigitalEndpoint } from '../data.js';

const noSignal = { status: 'no-signal', text: 'No signal' };
const stopped = { status: 'stopped', text: 'Simulation stopped' };
const unsupported = { status: 'unsupported', text: 'Not modeled here' };
const removed = { status: 'removed', text: 'Measurement point removed' };
const logicReadings = {
  undriven: { status: 'undriven', text: 'Undriven' },
  conflict: { status: 'conflict', text: 'Conflicting drives' },
  high: { status: 'high', text: 'HIGH' },
  low: { status: 'low', text: 'LOW' },
  unsupported,
};
const findPart = (state, id) => state.parts.find(part => part.id === id);
const domainOf = (state, endpoint) => {
  const part = findPart(state, endpoint[0]);
  return part && catalog[part.type]?.pins.includes(endpoint[1]) ? pinInfo(part.type, endpoint[1]).domain : null;
};
const power = value => Number.isFinite(value)
  ? { status: 'rf', value, text: formatDbm(value) }
  : noSignal;

export const formatDbm = value => `${value.toFixed(1)} dBm`;

export function isMeasurementPointPresent(state, point) {
  if (!point) return false;
  if (point.kind === 'wire') return state.wires.includes(point.wire);
  return !!domainOf(state, [point.id, point.pin]);
}

/** Observes the same running scalar RF solver and modeled digital drivers. */
export function readMeasurement(state, result, outputs, running, point) {
  if (!isMeasurementPointPresent(state, point)) return removed;
  if (!running) return stopped;

  if (point.kind === 'wire') {
    const { wire } = point;
    const domain = domainOf(state, wire.from);
    if (domain === 'rf') {
      const reading = result.rfWireSignals.get(wire);
      const fraction = Math.max(0, Math.min(1, Number.isFinite(point.fraction) ? point.fraction : .5));
      return reading ? power(reading.launchDbm - fraction * reading.lossDb) : noSignal;
    }
    if (domain !== 'gpio' || !result.gpioWires.has(wire)) return unsupported;
    // Connected opposing drivers are ambiguous everywhere on this junction's
    // incoming cables. Otherwise observe only this cable's own driver: there
    // is no multi-hop GPIO net solver and no inferred conduction through loads.
    const arrival = resolveDigitalEndpoint(state, outputs, ...wire.to, result.gpioWires);
    if (arrival.status === 'conflict') return logicReadings.conflict;
    const drive = readDigitalDrive(state, outputs, ...wire.from);
    return logicReadings[drive === undefined ? 'undriven' : drive ? 'high' : 'low'];
  }

  const endpoint = [point.id, point.pin];
  const domain = domainOf(state, endpoint);
  if (domain === 'rf') return power(result.rfPinLevels.get(JSON.stringify(endpoint)));
  if (domain !== 'gpio') return unsupported;
  return logicReadings[resolveDigitalEndpoint(state, outputs, ...endpoint, result.gpioWires).status];
}
