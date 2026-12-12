import { DEFAULT_HDL } from '../dist/fpga/example.js';
import { fpgaWiring } from '../dist/fpga/wiring.js';
import { compareFir } from '../dist/fpga/iq.js';
import { catalog } from '../dist/data.js';
import { simulateFpga } from '../native/fpga/simulate.mjs';
import { failure } from './reports.mjs';

export async function runFpgaProject(project, { signal, simulate = simulateFpga } = {}) {
  const boards = project.parts.filter(part => part.type === 'fpga');
  if (boards.length !== 1) return failure('fpga', 'A command-line FPGA project must contain exactly one FPGA.');
  const board = boards[0];
  const wiring = fpgaWiring(project, board.id);
  const samples = project.parts.find(part => part.id === wiring.sourceId)?.samples ?? [];
  const settings = { ...catalog.fpga.props, ...board.props, gpioMask: wiring.gpioMask };
  const run = await simulate({
    ...settings, source: board.source ?? DEFAULT_HDL, top: board.top ?? 'fluxbench_top', samples,
  }, { signal, verilatorPath: process.env.FLUXBENCH_VERILATOR });
  if (run.status !== 'ok') return failure('fpga', run.diagnostics.join('\n'), run.status);
  const comparison = (board.reference === 'fir5' || board.props?.reference === 'fir5')
    ? compareFir(samples, run.cycles, settings.resetCycles)
    : null;
  const checks = comparison ? [{
    id: 'fir-reference',
    label: comparison.message, message: comparison.message, compared: comparison.compared,
    passed: comparison.passed,
    ...comparison.firstMismatch,
  }] : [];
  return {
    version: 1, backend: 'fpga',
    status: !comparison ? 'completed' : comparison.passed ? 'passed' : 'failed',
    timeUnit: 'cycles', trace: run.cycles, checks, firstMismatch: comparison?.firstMismatch ? checks[0] : null,
    clockHz: run.clockHz,
    diagnostics: run.diagnostics,
    tools: { verilator: run.toolVersion },
  };
}
