import { DEFAULT_HDL } from '../dist/fpga/example.js';
import { fpgaWiring } from '../dist/fpga/wiring.js';
import { compareFir } from '../dist/fpga/iq.js';
import { catalog } from '../dist/data.js';
import { simulateFpga } from '../native/fpga/simulate.mjs';
import { readFpgaReference, compareFpgaReference } from './fpga-reference.mjs';
import { failure } from './reports.mjs';

export async function runFpgaProject(project, { signal, simulate = simulateFpga, workspace, trustedSourceSha256 } = {}) {
  const boards = project.parts.filter(part => part.type === 'fpga');
  if (boards.length !== 1) return failure('fpga', 'A command-line FPGA project must contain exactly one FPGA.');
  const board = boards[0];
  const wiring = fpgaWiring(project, board.id);
  const samples = project.parts.find(part => part.id === wiring.sourceId)?.samples ?? [];
  const settings = { ...catalog.fpga.props, ...board.props, gpioMask: wiring.gpioMask };
  let reference;
  try { reference = await readFpgaReference(board, project, workspace); } catch (error) { return failure('fpga', error.message, 'not checked'); }
  const run = await simulate({
    ...settings, trustedSourceSha256, source: board.source ?? DEFAULT_HDL, top: board.top ?? 'fluxbench_top', samples,
  }, { signal, verilatorPath: process.env.FLUXBENCH_VERILATOR });
  if (run.status === 'error' && run.assertionFailure) {
    return failure('fpga', run.assertionFailure, 'failed');
  }
  if (run.status !== 'ok') return failure('fpga', run.diagnostics.join('\n'), run.status);
  const comparison = (board.reference === 'fir5' || board.props?.reference === 'fir5')
    ? compareFir(samples, run.cycles, settings.resetCycles)
    : reference ? compareFpgaReference(samples, run.cycles, settings.resetCycles, reference) : null;
  const checks = comparison ? [{
    id: reference ? 'iq-reference' : 'fir-reference',
    label: comparison.message, message: comparison.message, compared: comparison.compared,
    passed: comparison.passed,
    ...comparison.firstMismatch,
  }] : [];
  return {
    version: 3, backend: 'fpga',
    status: !comparison ? 'not checked' : comparison.passed ? 'passed' : 'failed',
    timeUnit: 'cycles', trace: run.cycles, checks, firstMismatch: comparison?.firstMismatch ? checks[0] : null,
    clockHz: run.clockHz,
    diagnostics: !comparison ? [...run.diagnostics, 'Reference not checked: no numerical reference selected.'] : run.diagnostics,
    tools: { verilator: run.toolVersion },
  };
}
