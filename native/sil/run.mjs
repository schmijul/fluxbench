import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, realpath, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { UnoEmulator, loadAvr8js } from "./avr-emulator.mjs";
import { ManualGpioService } from "./gpio-service.mjs";
import { runReferenceHost } from "./host.mjs";
import { parseIntelHex } from "./intel-hex.mjs";
import { GPIO_PROFILE, PROFILE_ID, validateProjectGraph } from "./profile.mjs";
import { compileUno } from "./toolchain.mjs";

const SIL_DIR = path.dirname(fileURLToPath(import.meta.url));
const sha256 = (value) => createHash("sha256").update(value).digest("hex");
const CYCLES_PER_MS = GPIO_PROFILE.uno.clockHz / 1000;
const MAX_POST_HOST_CYCLES = 2 * CYCLES_PER_MS;

function inside(root, candidate) {
  const relative = path.relative(root, candidate);
  return relative === "" || (!relative.startsWith(`..${path.sep}`) && relative !== ".." && !path.isAbsolute(relative));
}

async function workspacePath(workspace, value, label, kind = "file") {
  if (typeof value !== "string" || !value || path.isAbsolute(value)) {
    throw new Error(`${label} must be a non-empty workspace-relative path.`);
  }
  const resolved = path.resolve(workspace, value);
  if (!inside(workspace, resolved)) throw new Error(`${label} escapes the selected workspace.`);
  const canonical = await realpath(resolved).catch(() => null);
  if (!canonical || !inside(workspace, canonical)) throw new Error(`${label} does not resolve to a local workspace path.`);
  const details = await stat(canonical);
  if (kind === "file" && !details.isFile()) throw new Error(`${label} must identify a file.`);
  if (kind === "file-or-directory" && !details.isFile() && !details.isDirectory()) {
    throw new Error(`${label} must identify a file or directory.`);
  }
  return canonical;
}

async function inputDigest(inputPath) {
  const hash = createHash("sha256");
  const root = inputPath;
  const visit = async (entryPath) => {
    const details = await stat(entryPath);
    if (details.isFile()) {
      hash.update(path.relative(root, entryPath).split(path.sep).join("/"));
      hash.update("\0");
      hash.update(await readFile(entryPath));
      hash.update("\0");
      return;
    }
    if (!details.isDirectory()) throw new Error(`SIL input ${entryPath} is not a regular file or directory.`);
    const entries = await readdir(entryPath, { withFileTypes: true });
    for (const entry of entries.sort((left, right) => left.name.localeCompare(right.name))) {
      if (entry.isSymbolicLink()) throw new Error(`SIL input directories cannot contain symbolic links: ${entry.name}.`);
      await visit(path.join(entryPath, entry.name));
    }
  };
  await visit(inputPath);
  return hash.digest("hex");
}

async function validateContext(ctx) {
  if (!ctx || typeof ctx !== "object") throw new Error("SIL runner context is required.");
  const workspace = await realpath(path.resolve(ctx.workspace ?? "")).catch(() => null);
  if (!workspace) throw new Error("The SIL workspace does not exist.");
  const projectPath = await workspacePath(workspace, path.relative(workspace, path.resolve(ctx.projectPath ?? "")), "projectPath");
  if (typeof ctx.outDir !== "string" || !ctx.outDir) throw new Error("The SIL output directory is required.");
  const outDir = path.resolve(ctx.outDir);
  await mkdir(outDir, { recursive: true });
  const canonicalOut = await realpath(outDir);
  return { workspace, projectPath, outDir: canonicalOut, signal: ctx.signal };
}

function silConfig(project) {
  const config = project?.backends?.sil;
  if (!config || typeof config !== "object") throw new Error("Project does not configure backends.sil.");
  if (config.version !== 1) throw new Error("Unsupported backends.sil version; expected 1.");
  if (!Array.isArray(config.inputs) || !config.inputs.length) throw new Error("backends.sil.inputs must explicitly select firmware and host source inputs.");
  if (config.board !== "uno" || config.fqbn !== "arduino:avr:uno") {
    throw new Error("This SIL backend only supports the Arduino Uno target arduino:avr:uno.");
  }
  validateProjectGraph(project, config);
  if (!config.firmware?.projectPart || !config.host?.source || !config.device?.projectPart || !config.levelShifter?.projectPart) {
    throw new Error("SIL firmware, host, device and level-shifter source/component selections are required.");
  }
  if (!config.inputs.includes(config.host.source)) {
    throw new Error(`Selected SIL source ${config.host.source} is missing from backends.sil.inputs.`);
  }
  if (config.firmware.source === "file") {
    if (!config.firmware.sketch) throw new Error("File-backed SIL firmware requires firmware.sketch.");
    if (!config.inputs.includes(config.firmware.sketch)) {
      throw new Error(`Selected SIL source ${config.firmware.sketch} is missing from backends.sil.inputs.`);
    }
  } else if (config.firmware.source === "project") {
    if (config.firmware.sketch && !config.inputs.includes(config.firmware.sketch)) {
      throw new Error(`Selected SIL baseline ${config.firmware.sketch} is missing from backends.sil.inputs.`);
    }
  } else {
    throw new Error("SIL firmware.source must be project or file.");
  }
  const deadlineUs = config.handshake?.deadlineUs;
  const pollUs = config.handshake?.pollUs;
  if (!Number.isSafeInteger(deadlineUs) || deadlineUs <= 0 || !Number.isSafeInteger(pollUs) || pollUs <= 0 || pollUs > deadlineUs) {
    throw new Error("SIL handshake deadlineUs and pollUs must be positive integer microseconds, with pollUs no greater than the deadline.");
  }
  if (!["python", "cpp"].includes(config.host.language)) throw new Error("SIL host.language must be python or cpp.");
  if (config.device.bank !== GPIO_PROFILE.b200.bank) throw new Error("This SIL profile supports only the FP0 GPIO bank.");
  if (config.device.mode !== "manual") throw new Error("This SIL profile supports only manual GPIO mode.");
  if (config.handshake.requestBit !== GPIO_PROFILE.b200.requestBit || config.handshake.acknowledgeBit !== GPIO_PROFILE.b200.acknowledgeBit) {
    throw new Error("This SIL profile fixes the request on FP0.0 and acknowledgment on FP0.1.");
  }
  return config;
}

function valueAt(trace, signal, tick) {
  let actual = null;
  for (const event of trace) {
    if (event.time > tick) break;
    if (event.signal === signal) actual = event.value;
  }
  return actual;
}

function checkCycle(atMs) {
  if (!Number.isFinite(atMs) || atMs < 0) return null;
  const cycle = Math.round(atMs * CYCLES_PER_MS);
  return Number.isSafeInteger(cycle) ? cycle : null;
}

function advanceForChecks(checks, emulator, deadlineCycles) {
  const limit = Math.min(deadlineCycles, emulator.cycles + MAX_POST_HOST_CYCLES);
  let target = emulator.cycles;
  for (const raw of checks) {
    const cycle = checkCycle(raw.atMs);
    if (cycle !== null && cycle > target && cycle <= limit) target = cycle;
  }
  // The host is gone; retain its final GPIO direction and levels, with no more host operations.
  if (target > emulator.cycles) emulator.advanceCycles(target - emulator.cycles);
}

function projectChecks(rawChecks, trace, simulatedThroughCycles, diagnostics) {
  const checks = [];
  for (const raw of rawChecks) {
    const tick = checkCycle(raw.atMs);
    const uncheckedReason = tick === null ? "invalid simulation timestamp"
      : tick > simulatedThroughCycles ? `cycle ${tick} is beyond the simulated horizon at cycle ${simulatedThroughCycles}`
      : null;
    const message = uncheckedReason && `Check ${raw.id} was not evaluated: ${uncheckedReason}.`;
    if (message) diagnostics.push(message);
    const actual = message ? null : valueAt(trace, raw.signal, tick);
    const tolerance = Number.isFinite(raw.tolerance) ? raw.tolerance : 0;
    const passed = !message && (typeof raw.expected === "number" && typeof actual === "number"
      ? Math.abs(actual - raw.expected) <= tolerance
      : actual === raw.expected);
    checks.push({
      id: raw.id,
      atMs: raw.atMs,
      signal: raw.signal,
      expected: raw.expected,
      actual,
      passed,
      ...(message ? { status: "unchecked", message } : {}),
      ...(raw.label ? { label: raw.label } : {}),
      ...(raw.tolerance !== undefined ? { tolerance } : {}),
    });
  }
  return checks;
}

function unsupportedCode(code) {
  return ["MISSING_ARDUINO_CLI", "MISSING_ARDUINO_CORE", "MISSING_AVR8JS", "MISSING_HOST_TOOL", "TOOL_VERSION_MISMATCH", "UNSUPPORTED_HOST"].includes(code);
}

function baseResult(status, diagnostics, extra = {}) {
  return {
    version: 1,
    backend: "sil",
    status,
    timeUnit: "cycles",
    clockHz: GPIO_PROFILE.uno.clockHz,
    profile: PROFILE_ID,
    trace: [],
    checks: [],
    firstMismatch: null,
    artifacts: [],
    diagnostics,
    ...extra,
  };
}

/**
 * Compile and execute the explicitly selected Uno firmware against the
 * deterministic B200mini manual-GPIO reference host.
 */
export async function runSil(project, ctx) {
  const diagnostics = [];
  let context;
  let config;
  try {
    context = await validateContext(ctx);
    config = silConfig(project);
  } catch (error) {
    return baseResult("error", [error.message]);
  }

  try {
    const manifestText = await readFile(path.join(SIL_DIR, "tools-manifest.json"), "utf8");
    const manifest = JSON.parse(manifestText);
    const inputs = new Map();
    for (const selected of config.inputs) {
      const selectedPath = await workspacePath(context.workspace, selected, `SIL input ${selected}`, "file-or-directory");
      inputs.set(selected, selectedPath);
    }
    const hostPath = inputs.get(config.host.source);
    if (!(await stat(hostPath)).isFile()) throw new Error("SIL host.source must identify a file.");
    const firmwareOut = path.join(context.outDir, "firmware");
    let compiledSketchPath;
    let firmwareSource;
    if (config.firmware.source === "project") {
      const source = project?.scripts?.[config.firmware.projectPart];
      if (typeof source !== "string" || !source.trim()) {
        throw new Error(`Project scripts does not contain firmware for ${config.firmware.projectPart}.`);
      }
      const sourceDir = path.join(context.outDir, "source", "firmware");
      await mkdir(sourceDir, { recursive: true });
      compiledSketchPath = path.join(sourceDir, "firmware.ino");
      await writeFile(compiledSketchPath, source, "utf8");
      firmwareSource = `project:scripts.${config.firmware.projectPart}`;
      if (config.firmware.sketch) {
        const baselinePath = inputs.get(config.firmware.sketch);
        const baselineDetails = await stat(baselinePath);
        if (baselineDetails.isFile()) {
          const baseline = await readFile(baselinePath, "utf8");
          if (baseline !== source) diagnostics.push("Compiled the project-embedded Uno sketch; it differs from the selected file-backed baseline.");
        }
      }
    } else {
      compiledSketchPath = inputs.get(config.firmware.sketch);
      firmwareSource = config.firmware.sketch;
    }

    // Do not compile project firmware or execute host code without an isolated staging sandbox.
    return baseResult("unavailable", ["Unsupported: SIL firmware and host execution require sandboxed input staging."]);
    // Check the private optional dependency before spending time compiling.
    loadAvr8js();
    const compiled = await compileUno({
      sketchPath: compiledSketchPath,
      outDir: firmwareOut,
      manifest,
      cwd: context.workspace,
      signal: context.signal,
    });
    const image = parseIntelHex(compiled.hex);
    const trace = [];
    let service;
    const emulator = new UnoEmulator(image, (event) => service?.observeUno(event));
    service = new ManualGpioService(emulator, trace, diagnostics, {
      uno: config.firmware.projectPart,
      usrp: config.device.projectPart,
    });
    const host = await runReferenceHost({
      language: config.host.language,
      sourcePath: hostPath,
      deadlineUs: config.handshake.deadlineUs,
      pollUs: config.handshake.pollUs,
    }, service, {
      cwd: context.workspace,
      outDir: path.join(context.outDir, "host"),
      signal: context.signal,
      timeoutMs: config.host.wallTimeoutMs ?? 15_000,
    });
    if (host.stderr.trim()) diagnostics.push(host.stderr.trim());

    const deadlineCycles = config.handshake.deadlineUs * (GPIO_PROFILE.uno.clockHz / 1_000_000);
    const acknowledgeSignal = `${config.device.projectPart}.pin.FP0.1`;
    const ack = trace.find((event) => event.signal === acknowledgeSignal && event.value === 1);
    const observedInTime = Boolean(ack && ack.time <= deadlineCycles);
    const hostObservedAck = host.code === 0;
    const handshakeCheck = {
      id: "sil-handshake-ack",
      atMs: config.handshake.deadlineUs / 1000,
      signal: acknowledgeSignal,
      expected: 1,
      actual: observedInTime && hostObservedAck ? 1 : 0,
      passed: observedInTime && hostObservedAck,
      label: "Host observes the Uno acknowledgment before the response deadline",
    };
    const hostEndCycles = emulator.cycles;
    const rawChecks = project?.scenario?.checks ?? [];
    if (hostObservedAck) {
      context.signal?.throwIfAborted();
      advanceForChecks(rawChecks, emulator, deadlineCycles);
    }
    const simulatedThroughCycles = emulator.cycles;
    const timing = { hostEndCycles, simulatedThroughCycles };
    const checks = [handshakeCheck, ...projectChecks(rawChecks, trace, simulatedThroughCycles, diagnostics)];
    // Missing evidence fails the run, but it is not an observed mismatch for verification suites.
    const firstMismatch = checks.find((check) => !check.passed && check.status !== "unchecked") ?? null;
    if (host.code !== 0 && host.code !== 3) {
      diagnostics.push(`Reference host exited with status ${host.code}${host.signal ? ` (${host.signal})` : ""}.`);
      return baseResult("error", diagnostics, { trace, checks, ...timing, firstMismatch });
    }
    if (host.code === 3 && observedInTime) diagnostics.push("The acknowledgment went HIGH in the trace, but the host reported a timeout.");
    const tools = {
      ...compiled.tools,
      avr8js: manifest.tools.avr8js,
      host: host.tool,
      hostVersion: host.toolVersion,
    };
    const runManifest = {
      schemaVersion: 1,
      profile: PROFILE_ID,
      board: manifest.board,
      tools,
      firmware: {
        source: firmwareSource,
        artifact: path.relative(context.outDir, compiled.hexPath).split(path.sep).join("/"),
        sha256: sha256(compiled.hex),
      },
      inputs: Object.fromEntries(await Promise.all([...inputs].map(async ([name, selectedPath]) => [name, await inputDigest(selectedPath)]))),
      toolsManifestSha256: sha256(manifestText),
    };
    const manifestPath = path.join(context.outDir, "sil-tools.json");
    const manifestOutput = `${JSON.stringify(runManifest, null, 2)}\n`;
    await writeFile(manifestPath, manifestOutput, "utf8");
    const artifacts = [
      {
        role: "firmware-hex",
        path: path.relative(context.outDir, compiled.hexPath).split(path.sep).join("/"),
        sha256: sha256(compiled.hex),
        bytes: Buffer.byteLength(compiled.hex),
      },
      {
        role: "tools-manifest",
        path: path.relative(context.outDir, manifestPath).split(path.sep).join("/"),
        sha256: sha256(manifestOutput),
        bytes: Buffer.byteLength(manifestOutput),
      },
    ];
    return baseResult(checks.every((check) => check.passed) ? "passed" : "failed", diagnostics, {
      trace,
      checks,
      ...timing,
      firstMismatch,
      artifacts,
      tools,
      artifact: runManifest.firmware,
      manifest: path.relative(context.outDir, manifestPath).split(path.sep).join("/"),
    });
  } catch (error) {
    const status = unsupportedCode(error?.code) ? "unsupported" : "error";
    return baseResult(status, [error.message, ...diagnostics]);
  }
}

export default runSil;
