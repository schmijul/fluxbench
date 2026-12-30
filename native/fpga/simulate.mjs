import { createHash } from "node:crypto";
import { DEFAULT_HDL } from "../../dist/fpga/example.js";
import { sandboxAvailable, sandboxInvocation } from "../sandbox.mjs";
import { spawn } from "node:child_process";
import { readFile, lstat, realpath, mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const BACKEND = "verilator";
const DEFAULT_TOP = "fluxbench_top";
const DEFAULT_CLOCK_HZ = 1_000_000;
const DEFAULT_RESET_CYCLES = 2;
const DEFAULT_TAIL_CYCLES = 4;
const DEFAULT_GPIO_MASK = 0;
const MAX_SOURCE_BYTES = 256 * 1024;
const MAX_PROCESS_OUTPUT = 1024 * 1024;
const VERSION_TIMEOUT_MS = 10_000;
const COMPILE_TIMEOUT_MS = 45_000;
const SIMULATION_TIMEOUT_MS = 10_000;
const TESTBENCH_PATH = fileURLToPath(new URL("./testbench.sv", import.meta.url));

function errorResult(message, extra = []) {
  return { status: "error", backend: BACKEND, diagnostics: [message, ...extra] };
}

function unavailableResult(message) {
  return { status: "unavailable", backend: BACKEND, diagnostics: [message] };
}

function appendBounded(current, chunk) {
  if (current.length >= MAX_PROCESS_OUTPUT) return current;
  const remaining = MAX_PROCESS_OUTPUT - current.length;
  return current + chunk.toString("utf8", 0, remaining);
}

function runProcess(command, args, { cwd, timeoutMs, signal, sandboxRoot, sandboxExecutable } = {}) {
  return new Promise((resolve) => {
    let child;
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    let aborted = false;
    let settled = false;
    let timer;
    let killTimer;

    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearTimeout(killTimer);
      signal?.removeEventListener("abort", abort);
      resolve({ stdout, stderr, timedOut, aborted, ...result });
    };
    const kill = (killSignal) => {
      if (!child || child.exitCode != null) return;
      try {
        if (process.platform === "win32") child.kill(killSignal);
        else process.kill(-child.pid, killSignal);
      } catch {
        child.kill(killSignal);
      }
    };
    const terminate = () => {
      kill("SIGTERM");
      killTimer = setTimeout(() => kill("SIGKILL"), 1_000);
      killTimer.unref();
    };
    const abort = () => {
      aborted = true;
      terminate();
    };

    if (signal?.aborted) {
      aborted = true;
      finish({ code: null, error: new Error("Operation was aborted before it started.") });
      return;
    }

    try {
      const invocation = sandboxRoot ? sandboxInvocation(command, args, sandboxRoot, cwd, {}, sandboxExecutable ?? null) : { command, args, env: { PATH: "/usr/bin:/bin", LANG: "C.UTF-8" } };
      child = spawn(invocation.command, invocation.args, {
        env: invocation.env,
        cwd,
        detached: process.platform !== "win32",
        shell: false,
        stdio: ["ignore", "pipe", "pipe"],
      });
    } catch (error) {
      finish({ code: null, error });
      return;
    }
    child.stdout.on("data", (chunk) => { stdout = appendBounded(stdout, chunk); });
    child.stderr.on("data", (chunk) => { stderr = appendBounded(stderr, chunk); });
    child.on("error", (error) => finish({ code: null, error }));
    child.on("close", (code, termSignal) => finish({ code, termSignal }));
    signal?.addEventListener("abort", abort, { once: true });
    timer = setTimeout(() => {
      timedOut = true;
      terminate();
    }, timeoutMs);
    timer.unref();
  });
}

function parseVersion(output) {
  return String(output).match(/\bVerilator\s+([0-9]+(?:\.[0-9A-Za-z_+.-]+)*)/i)?.[1] || null;
}

function verilatorExecutable(verilatorPath) {
  if (verilatorPath == null) return "verilator";
  if (typeof verilatorPath !== "string" || verilatorPath.length === 0 || verilatorPath.includes("\0")) {
    throw new Error("verilatorPath must name a Verilator executable.");
  }
  return verilatorPath;
}

async function queryVersion(verilatorPath, signal) {
  let executable;
  try {
    executable = verilatorExecutable(verilatorPath);
  } catch (error) {
    return { kind: "error", message: error.message };
  }
  const result = await runProcess(executable, ["--version"], {
    timeoutMs: VERSION_TIMEOUT_MS,
    signal,
  });
  if (result.aborted) return { kind: "cancelled" };
  if (result.error?.code === "ENOENT") return { kind: "missing" };
  if (result.timedOut) return { kind: "error", message: "Timed out while querying the Verilator version." };
  if (result.error || result.code !== 0) {
    return { kind: "error", message: "Could not execute Verilator to query its version." };
  }
  const version = parseVersion(`${result.stdout}\n${result.stderr}`);
  if (!version) return { kind: "error", message: "The configured executable is not a recognized Verilator compiler." };
  if (Number.parseInt(version, 10) < 5) {
    return {
      kind: "unsupported",
      version,
      message: `Verilator 5 or newer is required for timed FPGA simulation; found ${version}.`,
    };
  }
  return { kind: "ok", executable, version };
}

function integerInRange(value, name, minimum, maximum, fallback) {
  const actual = value == null ? fallback : value;
  if (!Number.isSafeInteger(actual) || actual < minimum || actual > maximum) {
    throw new Error(`${name} must be an integer from ${minimum} to ${maximum}.`);
  }
  return actual;
}

function stripComments(source) {
  let result = "";
  let index = 0;
  let quote = null;
  while (index < source.length) {
    const character = source[index];
    const next = source[index + 1];
    if (quote) {
      result += character;
      if (character === "\\") {
        result += next || "";
        index += 2;
        continue;
      }
      if (character === quote) quote = null;
      index += 1;
      continue;
    }
    if (character === '"') {
      quote = character;
      result += character;
      index += 1;
      continue;
    }
    if (character === "/" && next === "/") {
      result += "  ";
      index += 2;
      while (index < source.length && source[index] !== "\n") {
        result += " ";
        index += 1;
      }
      continue;
    }
    if (character === "/" && next === "*") {
      result += "  ";
      index += 2;
      while (index < source.length && !(source[index] === "*" && source[index + 1] === "/")) {
        result += source[index] === "\n" ? "\n" : " ";
        index += 1;
      }
      if (index < source.length) {
        result += "  ";
        index += 2;
      }
      continue;
    }
    result += character;
    index += 1;
  }
  return result;
}

function maskStrings(source) {
  let result = "";
  let index = 0;
  let quote = false;
  while (index < source.length) {
    const character = source[index];
    if (quote) {
      if (character === "\\") {
        result += "  ";
        index += 2;
        continue;
      }
      if (character === '"') quote = false;
      result += character === "\n" ? "\n" : " ";
      index += 1;
      continue;
    }
    if (character === '"') {
      quote = true;
      result += " ";
    } else {
      result += character;
    }
    index += 1;
  }
  return result;
}

export function rejectUnsupportedSource(source) {
  const withoutComments = stripComments(source);
  const code = maskStrings(withoutComments);
  if (/`\s*include\b/.test(code)) {
    throw new Error("HDL `include directives are not supported; provide all modules in source.");
  }
  if (/\b(?:import|export)\s*"DPI(?:-C)?"/i.test(withoutComments)) {
    throw new Error("HDL DPI imports and exports are not supported.");
  }
  const unsafeTask = code.match(/\$(?:c|system|fopen|fclose|fflush|fread|fwrite|fscanf|readmemh|readmemb|writememh|writememb|display|write|monitor|strobe|finish|stop|fatal|error|warning|info|dumpfile|dumpvars|dumpon|dumpoff|dumpall|dumplimit)\b/i);
  if (unsafeTask) {
    throw new Error(`HDL system task ${unsafeTask[0]} is not supported.`);
  }
}

function validateRequest(request) {
  if (!request || typeof request !== "object" || Array.isArray(request)) {
    throw new Error("The FPGA simulation request must be an object.");
  }
  if (typeof request.source !== "string" || request.source.trim().length === 0) {
    throw new Error("source must be a non-empty Verilog or SystemVerilog buffer.");
  }
  if (Buffer.byteLength(request.source, "utf8") > MAX_SOURCE_BYTES) {
    throw new Error(`source must not exceed ${MAX_SOURCE_BYTES} bytes.`);
  }
  rejectUnsupportedSource(request.source);
  const top = request.top == null ? DEFAULT_TOP : request.top;
  if (typeof top !== "string" || !/^[A-Za-z_][A-Za-z0-9_$]*$/.test(top)) {
    throw new Error("top must be a valid simple Verilog module name.");
  }
  const clockHz = integerInRange(request.clockHz, "clockHz", 1_000, 200_000_000, DEFAULT_CLOCK_HZ);
  const resetCycles = integerInRange(request.resetCycles, "resetCycles", 1, 64, DEFAULT_RESET_CYCLES);
  const tailCycles = integerInRange(request.tailCycles, "tailCycles", 0, 256, DEFAULT_TAIL_CYCLES);
  const gpioMask = integerInRange(request.gpioMask, "gpioMask", 0, 255, DEFAULT_GPIO_MASK);
  const samples = request.samples == null ? [] : request.samples;
  if (!Array.isArray(samples) || samples.length > 8192) {
    throw new Error("samples must be an array containing at most 8192 I/Q pairs.");
  }
  const normalizedSamples = samples.map((sample, sampleIndex) => {
    if (!Array.isArray(sample) || sample.length !== 2) {
      throw new Error(`samples[${sampleIndex}] must be a signed 16-bit [I,Q] pair.`);
    }
    return sample.map((value, valueIndex) => {
      if (!Number.isInteger(value) || value < -32768 || value > 32767) {
        const label = valueIndex === 0 ? "I" : "Q";
        throw new Error(`samples[${sampleIndex}][${label}] must be a signed 16-bit integer.`);
      }
      return value;
    });
  });
  return {
    source: request.source,
    trustedSourceSha256: request.trustedSourceSha256,
    top,
    clockHz,
    resetCycles,
    tailCycles,
    gpioMask,
    samples: normalizedSamples,
  };
}

function inputCycles(request) {
  const cycles = [];
  for (let cycle = 0; cycle < request.resetCycles; cycle += 1) {
    cycles.push({ reset: true, input: null });
  }
  for (const sample of request.samples) cycles.push({ reset: false, input: sample });
  for (let cycle = 0; cycle < request.tailCycles; cycle += 1) {
    cycles.push({ reset: false, input: null });
  }
  return cycles;
}

function vectorText(cycles, gpioMask) {
  return `${cycles.map(({ reset, input }) => [
    reset ? 1 : 0,
    input ? 1 : 0,
    input?.[0] ?? 0,
    input?.[1] ?? 0,
    gpioMask,
  ].join(" ")).join("\n")}\n`;
}

function stableDiagnostics(output, privateDirectory) {
  const escaped = privateDirectory.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const privatePath = new RegExp(escaped, "g");
  const lines = String(output)
    .replace(privatePath, "<temporary-fpga-run>")
    .replace(/\/work\//g, "<temporary-fpga-run>/")
    .split(/\r?\n/)
    .map((line) => line.trimEnd())
    .filter((line) => line && !/^make: (?:Entering|Leaving) directory/.test(line));
  const limited = lines.slice(0, 50).map((line) => line.slice(0, 2000));
  if (lines.length > limited.length) limited.push("Additional Verilator diagnostics were omitted.");
  return limited;
}

function parseCycles(stdout, expectedCycles, gpioMask) {
  const records = [];
  let protocolError = null;
  for (const line of stdout.split(/\r?\n/)) {
    if (line.startsWith("FLUXBENCH_ERROR ")) {
      protocolError = `The fixed testbench reported: ${line.slice("FLUXBENCH_ERROR ".length)}.`;
      continue;
    }
    if (!line.startsWith("FLUXBENCH ")) continue;
    const fields = line.slice("FLUXBENCH ".length).trim().split(/\s+/).map(Number);
    if (fields.length !== 9 || fields.some((value) => !Number.isSafeInteger(value))) {
      protocolError = "Verilator produced a malformed FPGA cycle record.";
      continue;
    }
    const [cycle, reset, inputValid, inputI, inputQ, outputValid, outputI, outputQ, gpioOut] = fields;
    const expected = expectedCycles[records.length];
    if (
      !expected || cycle !== records.length || reset !== Number(expected.reset) ||
      inputValid !== Number(expected.input !== null) ||
      (expected.input && (inputI !== expected.input[0] || inputQ !== expected.input[1])) ||
      ![0, 1].includes(outputValid) || gpioOut < 0 || gpioOut > 255
    ) {
      protocolError = "Verilator produced an inconsistent FPGA cycle record.";
      continue;
    }
    records.push({
      cycle,
      reset: Boolean(reset),
      input: expected.input,
      output: outputValid ? [outputI, outputQ] : null,
      gpioIn: gpioMask,
      gpioOut,
    });
  }
  if (protocolError) throw new Error(protocolError);
  if (records.length !== expectedCycles.length) {
    throw new Error(`Verilator returned ${records.length} cycle records; expected ${expectedCycles.length}.`);
  }
  return records;
}

export async function fpgaStatus({ verilatorPath } = {}) {
  const version = await queryVersion(verilatorPath);
  if (version.kind === "missing") {
    return {
      backend: BACKEND,
      available: false,
      diagnostics: ["Verilator was not found. Install it or ensure the verilator executable is on PATH."],
    };
  }
  if (version.kind === "unsupported") {
    return {
      backend: BACKEND,
      available: false,
      toolVersion: version.version,
      diagnostics: [version.message],
    };
  }
  if (version.kind !== "ok") {
    return {
      backend: BACKEND,
      available: false,
      diagnostics: [version.message || "Verilator is unavailable."],
    };
  }
  if (!sandboxAvailable()) return {backend: BACKEND, available:false, diagnostics:["Unsupported: native HDL requires a working Linux namespace sandbox (bubblewrap, prlimit and Python 3) with a passing confinement self-test."]};
  return {
    backend: BACKEND,
    available: true,
    toolVersion: version.version,
    diagnostics: [`Verilator ${version.version} is available.`],
  };
}

const MAX_BATCH_CASES = 32;
const MAX_BATCH_CYCLES = 65_536;
const BUILD_FIELDS = new Set(["source", "top", "clockHz", "trustedSourceSha256"]);
const STIMULUS_FIELDS = new Set(["resetCycles", "tailCycles", "gpioMask", "samples"]);

function ensureFields(value, allowed, label) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`${label} must be an object.`);
  }
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) throw new Error(`${label} has an unsupported field: ${key}.`);
  }
}

async function simulateCompiled(executable, runDirectory, privateDirectory, validated, version, compilerDiagnostics, signal) {
  try {
    await mkdir(runDirectory, { mode: 0o700 });
    const expectedCycles = inputCycles(validated);
    await writeFile(path.join(runDirectory, "vectors.txt"), vectorText(expectedCycles, validated.gpioMask), {
      encoding: "utf8",
      mode: 0o600,
    });
    const simulation = await runProcess("/run/fluxbench-sim", [], {
      cwd: runDirectory,
      sandboxRoot: runDirectory,
      sandboxExecutable: executable,
      timeoutMs: SIMULATION_TIMEOUT_MS,
      signal,
    });
    if (simulation.aborted) return errorResult("FPGA simulation was cancelled while running.");
    if (simulation.timedOut) return errorResult(`FPGA simulation exceeded ${SIMULATION_TIMEOUT_MS} ms.`);
    if (simulation.error || simulation.code !== 0) {
      // Drop cycle protocol records before capping diagnostics. An assertion
      // can fail long after the first fifty clock edges.
      const output = `${simulation.stdout}\n${simulation.stderr}`.replace(/^FLUXBENCH .*$/gm, "");
      const diagnostics = stableDiagnostics(output, privateDirectory);
      const result = errorResult("The compiled FPGA simulation failed.", diagnostics);
      const assertion = diagnostics.find(line => /%Error: source\.sv:\d+: .*Assertion failed/i.test(line));
      if (assertion) result.assertionFailure = assertion;
      return result;
    }
    const cycles = parseCycles(simulation.stdout, expectedCycles, validated.gpioMask);
    return {
      status: "ok",
      backend: BACKEND,
      toolVersion: version.version,
      clockHz: validated.clockHz,
      cycles,
      diagnostics: [...compilerDiagnostics],
    };
  } catch (error) {
    return errorResult(error instanceof Error ? error.message : String(error));
  }
}

// The build runs inside a writable namespace. Never bind a path supplied
// by it into another namespace until checked against our own build root.
export async function confinedModelArtifact(privateDirectory) {
  const root=await realpath(privateDirectory);
  const build=path.join(root,"obj_dir");
  const artifact=path.join(build,"fluxbench-sim");
  const dir=await lstat(build);
  if (!dir.isDirectory() || dir.isSymbolicLink() || await realpath(build)!==build)
    throw new Error("Unsupported compiled FPGA model directory.");
  const details=await lstat(artifact);
  if (!details.isFile() || details.isSymbolicLink() || details.nlink!==1 ||
      details.size<1 || details.size>64*1024*1024 || !(details.mode & 0o111) ||
      await realpath(artifact)!==artifact)
    throw new Error("Unsupported compiled FPGA model artifact.");
  return artifact;
}

async function simulateValidated(validatedCases, { signal, verilatorPath } = {}) {
  const validated = validatedCases[0];
  const version = await queryVersion(verilatorPath, signal);
  if (version.kind === "missing") {
    return unavailableResult("Verilator was not found. Install it or ensure the verilator executable is on PATH.");
  }
  if (version.kind === "unsupported") return unavailableResult(version.message);
  if (version.kind === "cancelled") return errorResult("FPGA simulation was cancelled.");
  if (version.kind !== "ok") return errorResult(version.message || "Verilator is unavailable.");

  if (!sandboxAvailable()) return unavailableResult("Unsupported: native HDL requires a working Linux namespace sandbox (bubblewrap, prlimit and Python 3) with a passing confinement self-test.");
  const sourceHash = createHash("sha256").update(validated.source, "utf8").digest("hex");
  if (!(validated.source === DEFAULT_HDL && validated.top === DEFAULT_TOP) && validated.trustedSourceSha256 !== sourceHash) {
    return errorResult("Untrusted HDL: explicitly approve the exact source SHA-256 before running.");
  }
  let privateDirectory;
  try {
    privateDirectory = await mkdtemp(path.join(tmpdir(), "fluxbench-fpga-"));
    const buildDirectory = path.join(privateDirectory, "obj_dir");
    await mkdir(buildDirectory, { mode: 0o700 });
    await Promise.all([
      writeFile(path.join(privateDirectory, "source.sv"), validated.source, { encoding: "utf8", mode: 0o600 }),
      writeFile(path.join(privateDirectory, "testbench.sv"), await readFile(TESTBENCH_PATH), { mode: 0o600 }),
    ]);
    const clockPeriodPs = Math.round(1_000_000_000_000 / validated.clockHz);
    const compile = await runProcess(version.executable, [
      "--binary",
      "--timing",
      "--assert",
      "-Werror-WIDTH",
      "--language", "1800-2017",
      "--Wall",
      "--Wno-fatal",
      "--no-relative-includes",
      "--top-module", "fluxbench_tb",
      "--Mdir", "obj_dir",
      "-o", "fluxbench-sim",
      `-DFLUXBENCH_DUT=${validated.top}`,
      `-GCLOCK_PERIOD_PS=64'sd${clockPeriodPs}`,
      "source.sv",
      "testbench.sv",
    ], {
      cwd: privateDirectory,
      sandboxRoot: privateDirectory,
      timeoutMs: COMPILE_TIMEOUT_MS,
      signal,
    });
    if (compile.aborted) return errorResult("FPGA simulation was cancelled during compilation.");
    if (compile.timedOut) return errorResult(`Verilator compilation exceeded ${COMPILE_TIMEOUT_MS} ms.`);
    if (compile.error || compile.code !== 0) {
      const diagnostics = stableDiagnostics(`${compile.stdout}\n${compile.stderr}`, privateDirectory);
      return errorResult("Verilator compilation failed.", diagnostics);
    }

    const executable = await confinedModelArtifact(privateDirectory);
    const compilerDiagnostics = stableDiagnostics(`${compile.stdout}\n${compile.stderr}`, privateDirectory)
      .filter((line) => line.startsWith("%Warning"));
    const results = [];
    for (const [index, stimulus] of validatedCases.entries()) {
      if (signal?.aborted) return errorResult("FPGA simulation was cancelled while running.");
      const result = await simulateCompiled(executable, path.join(privateDirectory, `case-${index}`),
        privateDirectory, stimulus, version, compilerDiagnostics, signal);
      if (signal?.aborted) return errorResult("FPGA simulation was cancelled while running.");
      results.push(result);
    }
    return { status: "ok", backend: BACKEND, results };
  } catch (error) {
    return errorResult(error instanceof Error ? error.message : String(error));
  } finally {
    if (privateDirectory) await rm(privateDirectory, { recursive: true, force: true }).catch(() => {});
  }
}

export async function simulateFpga(request, options) {
  let validated;
  try {
    validated = validateRequest(request);
  } catch (error) {
    return errorResult(error instanceof Error ? error.message : String(error));
  }
  const batch = await simulateValidated([validated], options);
  return batch.status === "ok" ? batch.results[0] : batch;
}

/**
 * Compile one immutable DUT/configuration once and run independent stimuli.
 * Artifacts never survive the call, and no vectors are compiled into the binary.
 */
export async function simulateFpgaBatch(build, stimuli, options) {
  let validatedCases;
  try {
    ensureFields(build, BUILD_FIELDS, "FPGA batch build");
    if (!Array.isArray(stimuli) || stimuli.length < 1 || stimuli.length > MAX_BATCH_CASES) {
      throw new Error(`FPGA batch must contain 1 to ${MAX_BATCH_CASES} stimulus cases.`);
    }
    const { source, top, clockHz, trustedSourceSha256 } = validateRequest(build);
    let totalCycles = 0;
    validatedCases = Array.from(stimuli, (stimulus, index) => {
      const label = `FPGA batch case ${index + 1}`;
      ensureFields(stimulus, STIMULUS_FIELDS, label);
      let validated;
      try {
        validated = validateRequest({ source, top, clockHz, trustedSourceSha256, ...stimulus });
      } catch (error) {
        throw new Error(`${label}: ${error.message}`);
      }
      totalCycles += validated.resetCycles + validated.samples.length + validated.tailCycles;
      if (totalCycles > MAX_BATCH_CYCLES) {
        throw new Error(`FPGA batch must not exceed ${MAX_BATCH_CYCLES} total cycles.`);
      }
      return validated;
    });
  } catch (error) {
    return errorResult(error instanceof Error ? error.message : String(error));
  }
  return simulateValidated(validatedCases, options);
}
