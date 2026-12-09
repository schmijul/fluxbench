import { catalog, pinInfo } from '../data.js';
import { readDigitalDrive } from './logic.js';

const noSignal = { status: 'no-signal', text: 'No signal' };
const undriven = { status: 'undriven', text: 'Undriven' };
const stopped = { status: 'stopped', text: 'Simulation stopped' };
const unsupported = { status: 'unsupported', text: 'Not modeled here' };
const removed = { status: 'removed', text: 'Measurement point removed' };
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

function digitalReading(drives) {
  const explicit = drives.filter(value => value !== undefined).map(Boolean);
  if (!explicit.length) return undriven;
  if (explicit.some(value => value !== explicit[0])) return { status: 'conflict', text: 'Conflicting drives' };
  return explicit[0] ? { status: 'high', text: 'HIGH' } : { status: 'low', text: 'LOW' };
}

function digitalDriversAt(state, result, outputs, endpoint) {
  const values = [readDigitalDrive(state, outputs, ...endpoint)];
  for (const wire of result.gpioWires) {
    if (wire.to[0] === endpoint[0] && wire.to[1] === endpoint[1]) {
      values.push(readDigitalDrive(state, outputs, ...wire.from));
    }
  }
  return values;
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
    const arrival = digitalReading(digitalDriversAt(state, result, outputs, wire.to));
    return arrival.status === 'conflict' ? arrival : digitalReading([readDigitalDrive(state, outputs, ...wire.from)]);
  }

  const endpoint = [point.id, point.pin];
  const domain = domainOf(state, endpoint);
  if (domain === 'rf') return power(result.rfPinLevels.get(JSON.stringify(endpoint)));
  if (domain !== 'gpio') return unsupported;
  return digitalReading(digitalDriversAt(state, result, outputs, endpoint));
}
