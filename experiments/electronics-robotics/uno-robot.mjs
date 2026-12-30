import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { UnoEmulator } from '../../native/sil/avr-emulator.mjs';
import { parseIntelHex } from '../../native/sil/intel-hex.mjs';
import { runScenario, stepUs } from '../../dist/robotics/model.mjs';

const cyclesPerUs = 16;
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));

function makeCompiledController(image, trace) {
  let inputs;
  const output = {
    D5: {edges: [], index: 0, level: 0},
    D6: {edges: [], index: 0, level: 0},
  };
  const uno = new UnoEmulator(image, undefined, {
    readVoltage(pin) {
      if (!inputs) return 0;
      const reading = pin === 'A0' ? inputs.leftSensor : pin === 'A1' ? inputs.rightSensor : 0;
      return clamp(reading, 0, 1) * 5;
    },
    onTrace(p) {
      if (p.quantity === 'logic' && output[p.source]) output[p.source].edges.push(p);
      if (output[p.source] || p.source === 'A0' || p.source === 'A1') trace.push(p);
    },
  });
  function duty(state, start, end) {
    let high = 0, last = start;
    for (; state.index < state.edges.length && state.edges[state.index].cycles <= end; state.index++) {
      const edge = state.edges[state.index];
      const at = Math.max(start, edge.cycles);
      high += state.level * (at - last);
      last = at;
      state.level = edge.value;
    }
    return (high + state.level * (end - last)) / (end - start);
  }
  return frame => {
    inputs = frame;
    const start = frame.timeUs * cyclesPerUs;
    const end = start + stepUs * cyclesPerUs;
    uno.advanceCycles(end - uno.cycles);
    return { left: duty(output.D5, start, end), right: duty(output.D6, start, end) };
  };
}

export function simulateUnoRobot(image, { fault, payload = "light", surface = "smooth", steps = 150 } = {}) {
  const firmwareTrace = [];
  const scenario = runScenario({ fault, payload, surface, steps, controller: makeCompiledController(image, firmwareTrace) });
  return { format: 'fluxbench-uno-robot-replay-v1', controller: 'compiled-uno',
    fault: fault ?? 'none', payload, surface, ...scenario, firmwareTrace };
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const args = process.argv.slice(3);
  const unknown = args.find(arg => arg !== '--trace' && !/^--payload=(light|heavy)$/.test(arg) && !/^--surface=(smooth|carpet)$/.test(arg) && !/^--fault=(none|weak-battery|left-sensor-open)$/.test(arg));
  if (unknown) {
    console.error('Unsupported option: '+unknown);
    process.exitCode = 2;
  } else if (!process.argv[2]) {
    console.error('Usage: node experiments/electronics-robotics/uno-robot.mjs <firmware.hex> [--trace] [--payload=light|heavy] [--surface=smooth|carpet] [--fault=none|weak-battery|left-sensor-open]');
    process.exitCode = 2;
  } else {
    const image = parseIntelHex(await readFile(process.argv[2], 'utf8'));
    const fault = args.find(arg => arg.startsWith('--fault='))?.slice(8);
    const payload = args.find(arg => arg.startsWith('--payload='))?.slice(10);
    const surface = args.find(arg => arg.startsWith('--surface='))?.slice(10);
    const result = simulateUnoRobot(image, { fault, payload, surface });
    const f = result.frames.at(-1);
    console.log(JSON.stringify(process.argv.includes('--trace') ? result : {
      frames: result.frames.length, firmwareSamples: result.firmwareTrace.length,
      finalX: f.x, finalY: f.y, finalVoltage: f.voltage,
    }, null, 2));
  }
}
