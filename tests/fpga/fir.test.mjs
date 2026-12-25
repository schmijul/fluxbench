import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { createFirExample, DEFAULT_HDL } from "../../dist/fpga/example.js";
import { compareFir, firReference, spectrum } from "../../dist/fpga/iq.js";

function referenceCycles(samples, resetCycles, tailCycles) {
  const outputs = firReference(samples);
  return Array.from({ length: resetCycles + samples.length + tailCycles }, (_, cycle) => {
    const sampleIndex = cycle - resetCycles;
    const valid = sampleIndex >= 0 && sampleIndex < samples.length;
    return {
      cycle,
      reset: cycle < resetCycles,
      input: valid ? [...samples[sampleIndex]] : null,
      output: valid ? [...outputs[sampleIndex]] : null,
      gpioIn: 1,
      gpioOut: 1,
    };
  });
}

test("strict FIR comparison covers reset, valid samples, both lanes and tail", () => {
  const samples = [[-32768, 32767], [-1, 1], [32767, -32768], [19, -20]];
  const cycles = referenceCycles(samples, 2, 3);
  assert.deepEqual(compareFir(samples, cycles, 2), {
    passed: true,
    compared: 4,
    message: "FIR reference matched 4 samples across 9 cycles.",
    firstMismatch: null,
  });

  const wrongQ = structuredClone(cycles);
  wrongQ[4].output[1] += 1;
  const mismatch = compareFir(samples, wrongQ, 2);
  assert.equal(mismatch.passed, false);
  assert.equal(mismatch.compared, 2);
  assert.deepEqual(mismatch.firstMismatch, {
    cycle: 4,
    field: "output.q",
    expected: cycles[4].output,
    actual: wrongQ[4].output,
  });

  const tailValid = structuredClone(cycles);
  tailValid.at(-1).output = [0, 0];
  assert.equal(compareFir(samples, tailValid, 2).firstMismatch.field, "output.valid");
  const badCycle = structuredClone(cycles);
  badCycle[0].cycle = 1;
  assert.equal(compareFir(samples, badCycle, 2).firstMismatch.field, "cycle");
});

test("FIR example is fresh, uses the real HDL and contains both coherent tones", async () => {
  const diskHdl = await readFile(new URL("../../dist/examples/fir.sv", import.meta.url), "utf8");
  assert.equal(DEFAULT_HDL, diskHdl);
  const state = createFirExample(diskHdl);
  const other = createFirExample(diskHdl);
  const fpga = state.parts.find((part) => part.type === "fpga");
  const iqSource = state.parts.find((part) => part.type === "iqSource");
  assert.equal(fpga.source, diskHdl);
  assert.equal(fpga.reference, "fir5");
  assert.equal(iqSource.samples.length, 256);
  assert.notEqual(iqSource.samples, other.parts.find((part) => part.type === "iqSource").samples);
  assert.ok(state.wires.some((wire) => wire.from[1] === "IQ_OUT" && wire.to[1] === "IQ_IN"));
  assert.ok(state.wires.some((wire) => wire.from[1] === "GPIO_OUT0" && wire.to[1] === "A"));

  const bins = spectrum(iqSource.samples, 1_000_000);
  const at = (frequencyHz) => bins.find((bin) => bin.frequencyHz === frequencyHz).dbfs;
  assert.ok(at(1_000_000 / 32) > -5);
  assert.ok(at(3_000_000 / 8) > -13);
});

test("reference HDL runs in the native simulator", async (t) => {
  let native;
  try {
    native = await import("../../native/fpga/simulate.mjs");
  } catch (error) {
    if (process.env.CI) throw error;
    t.skip(`native FPGA runner is not present yet: ${error.message}`);
    return;
  }
  const status = await native.fpgaStatus({});
  if (!status.available) {
    if (process.env.CI) assert.fail(status.diagnostics?.join(" "));
    t.skip(status.diagnostics?.join(" ") || "Verilator is unavailable");
    return;
  }

  const source = await readFile(new URL("../../dist/examples/fir.sv", import.meta.url), "utf8");
  const samples = [
    [-32768, 32767],
    [32767, -32768],
    [-1, 1],
    [0, 0],
    [16384, -16384],
    [-12345, 23456],
  ];
  const result = await native.simulateFpga({
    source,
    trustedSourceSha256: createHash("sha256").update(source).digest("hex"),
    top: "fluxbench_top",
    clockHz: 1_000_000,
    resetCycles: 2,
    tailCycles: 4,
    gpioMask: 1,
    samples,
  });
  assert.equal(result.status, "ok", result.diagnostics?.join("\n"));
  assert.equal(result.backend, "verilator");
  assert.equal(result.cycles.length, 12);
  assert.ok(result.cycles.every((cycle) => cycle.gpioIn === 1 && cycle.gpioOut === 1));
  assert.equal(compareFir(samples, result.cycles, 2).passed, true);

  const deliberatelyWrong = structuredClone(result.cycles);
  deliberatelyWrong[3].output[0] += 1;
  const mismatch = compareFir(samples, deliberatelyWrong, 2);
  assert.equal(mismatch.passed, false);
  assert.equal(mismatch.firstMismatch.cycle, 3);
  assert.equal(mismatch.firstMismatch.field, "output.i");
});

test('empty FIR input is not a successful comparison', () => {
  assert.deepEqual(compareFir([], referenceCycles([], 2, 4), 2), {
    passed: false, compared: 0,
    message: 'FIR reference not checked: no input samples.', firstMismatch: null,
  });
});

test('CLI FPGA entry distinguishes unchecked, passing, mismatching and non-reference runs', async () => {
  const { runFpgaProject } = await import('../../cli/fpga.mjs');
  const simulate = async ({samples, resetCycles, tailCycles}) => ({
    status: 'ok', cycles: referenceCycles(samples, resetCycles, tailCycles),
    diagnostics: [], clockHz: 1_000_000, toolVersion: 'test stub',
  });
  const make = () => createFirExample(DEFAULT_HDL);
  for (const disconnected of [false, true]) {
    const project = make();
    if (disconnected) project.wires = project.wires.filter(w => w.to[1] !== 'IQ_IN' || w.to[0] !== 'fir-fpga');
    else project.parts.find(p => p.type === 'iqSource').samples = [];
    const report = await runFpgaProject(project, {simulate});
    assert.equal(report.status, 'failed');
    assert.equal(report.checks[0].passed, false);
    assert.equal(report.checks[0].compared, 0);
    assert.match(report.checks[0].message, /not checked: no input samples/);
    assert.equal(report.firstMismatch, null);
    delete project.parts.find(p => p.type === 'fpga').reference;
    assert.equal((await runFpgaProject(project, {simulate})).status, 'not checked');
  }
  for (const count of [1, 256]) {
    const project = make();
    project.parts.find(p => p.type === 'iqSource').samples = project.parts.find(p => p.type === 'iqSource').samples.slice(0, count);
    const report = await runFpgaProject(project, {simulate});
    assert.equal(report.status, 'passed');
    assert.equal(report.checks[0].compared, count);
  }
  const wrong = async options => {
    const result = await simulate(options);
    result.cycles[options.resetCycles].output[0] += 1;
    return result;
  };
  const report = await runFpgaProject(make(), {simulate: wrong});
  assert.equal(report.status, 'failed');
  assert.equal(report.firstMismatch.field, 'output.i');
});

test('all FPGA result paths use v2 and unchecked or unavailable never exit green', async () => {
  const { runFpgaProject } = await import('../../cli/fpga.mjs');
  const { exitCode } = await import('../../cli/reports.mjs');
  const simulate = async ({samples,resetCycles,tailCycles}) => ({
    status:'ok',cycles:referenceCycles(samples,resetCycles,tailCycles),diagnostics:[],
    clockHz:1000000, toolVersion:'fixture',
  });
  const missing = createFirExample(DEFAULT_HDL);
  delete missing.parts.find(p=>p.type==='fpga').reference;
  const bad = createFirExample(DEFAULT_HDL);
  bad.parts.find(p=>p.type==='fpga').reference='missing.csv';
  const unavailable = await runFpgaProject(createFirExample(DEFAULT_HDL),{
    simulate:async()=>({status:'unavailable',diagnostics:['Unsupported: fixture sandbox unavailable']}),
  });
  const reports = [await runFpgaProject(missing,{simulate}),await runFpgaProject(bad,{simulate}),unavailable];
  assert.deepEqual(reports.map(r=>r.version),[2,2,2]);
  assert.deepEqual(reports.map(r=>r.status),['not checked','not checked','unavailable']);
  assert.deepEqual(reports.map(exitCode),[2,2,2]);
});
