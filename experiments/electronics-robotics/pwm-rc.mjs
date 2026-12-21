import { readFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { UnoEmulator } from '../../native/sil/avr-emulator.mjs';
import { parseIntelHex } from '../../native/sil/intel-hex.mjs';
import { createRcSampler } from '../../dist/bench/rc-sampler.mjs';
import { workbenchNetlist } from '../../dist/bench/wired-circuit.mjs';

const supplyV = 5;
const projectFile = new URL('./pwm-rc.fluxbench.json', import.meta.url);

export function circuitFromProject(project) {
  const { endpointNets, parts, componentModels } = workbenchNetlist(project);
  const net = (id, pin) => endpointNets[JSON.stringify([id, pin])];
  const r = parts.find(p => p.id === componentModels.r);
  const c = parts.find(p => p.id === componentModels.c);
  const input = net('r', 'P1');
  const output = net('r', 'P2');
  const gnd = net('uno', 'GND');
  const pin = net('uno', 'D5');
  if (![r?.value, c?.value].every(v => Number.isFinite(v) && v > 0) ||
      ![input, output, gnd].every(n => typeof n === 'string') ||
      output !== net('c', 'P1') || output !== net('uno', 'A0') ||
      gnd !== net('c', 'P2') || output === input || output === gnd ||
      !((input === pin && pin !== gnd) || (input === gnd && pin !== gnd))) {
    throw new Error('Expected D5 or ground through R to A0 and C from A0 to ground.');
  }
  return { resistanceOhms: r.value, capacitanceFarads: c.value, groundedInput: input === gnd };
}

export function groundingVariant(project) {
  let matches = 0;
  const wires = project.wires.map(wire => {
    const is = (p, id, pin) => p[0] === id && p[1] === pin;
    if (is(wire.from, 'uno', 'D5') && is(wire.to, 'r', 'P1')) {
      matches++;
      return {...wire, from: ['uno', 'GND']};
    }
    return wire;
  });
  if (matches !== 1) throw new Error('Expected one D5-to-resistor fixture wire.');
  return {...project, wires};
}

// A deliberately small executable integration fixture. It does not imply a
// general-purpose circuit-to-AVR coupling or claim any measured hardware behavior.
export function runPwmRc(image, project) {
  const rc = createRcSampler({ ...circuitFromProject(project), initialVolts: 0 });
  const trace = [];
  const uno = new UnoEmulator(image, undefined, {
    readVoltage(pin, timeUs) {
      return pin === 'A0' ? rc.sample(timeUs) : 0;
    },
    onTrace(point) {
      if (point.source === 'D5' && point.quantity === 'logic') {
        rc.drive(point.timeUs, supplyV * point.value);
        trace.push(point);
      } else if (point.source === 'A0') {
        trace.push(point);
      }
    },
  });
  uno.advanceUs(50_000);
  return trace;
}

export function comparePwmRc(image, project) {
  const connected = runPwmRc(image, project);
  const grounded = runPwmRc(image, groundingVariant(project));
  const pulse = trace => trace.filter(p => p.source === 'D5' && p.quantity === 'logic');
  const samples = trace => trace.filter(p => p.source === 'A0' && p.quantity === 'adc' && p.timeUs >= 10_000);
  const pos = samples(connected);
  const neg = samples(grounded);
  const pe = pulse(connected);
  const ne = pulse(grounded);
  const voltsAt = new Map(connected.filter(p => p.source === 'A0' && p.quantity === 'voltage').map(p => [p.cycles ?? p.timeUs, p.value]));
  const checks = {
    actualPwm: pe.length >= 10 && pe.some(p => p.value === 0) && pe.some(p => p.value === 1),
    pwmUnchanged: JSON.stringify(pe) === JSON.stringify(ne),
    connectedNonzero: pos.length > 10 && pos.every(p => p.value > 0 && p.value < 1023),
    groundedZero: neg.length > 10 && neg.every(p => p.value === 0),
    quantization: pos.length > 10 && pos.every(p => {
      const volts = voltsAt.get(p.sampleCycles ?? p.sampleTimeUs);
      return Number.isFinite(volts) && Math.abs(p.value - Math.min(1023, Math.floor(1024 * volts / supplyV))) <= 1;
    }),
  };
  return {checks, pass: Object.values(checks).every(Boolean), connected, grounded};
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  if (!process.argv[2]) {
    console.error(`Usage: node ${fileURLToPath(import.meta.url)} <firmware.hex> [--trace]`);
    process.exitCode = 2;
  } else {
    const project = JSON.parse(await readFile(projectFile, 'utf8'));
    const result = comparePwmRc(parseIntelHex(await readFile(process.argv[2], 'utf8')), project);
    console.log(JSON.stringify(process.argv.includes('--trace') ? result : { pass: result.pass, checks: result.checks }, null, 2));
    process.exitCode = Number(!result.pass);
  }
}
