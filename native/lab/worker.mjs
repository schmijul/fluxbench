#!/usr/bin/env node

import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { mkdir, readFile, realpath, rmdir, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { compareUhdVersion, MINIMUM_UHD_VERSION } from "./uhd-version.mjs";

const REQUIRED_PRODUCT = "B206mini-i";
const MAX_MESSAGE_BYTES = 256 * 1024;
const MAX_PROCESS_OUTPUT = 4 * 1024 * 1024;
const MAX_CAPTURE_BYTES = 2 * 1024 * 1024;

function sha256(data) {
  return createHash("sha256").update(data).digest("hex");
}

function isSha256(value) {
  return typeof value === "string" && /^[a-f0-9]{64}$/i.test(value);
}

function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function safeSerial(value) {
  return typeof value === "string" && /^[A-Za-z0-9._-]+$/.test(value);
}

function absoluteCommand(value, label) {
  if (typeof value !== "string" || !path.isAbsolute(value) || !/^\/[A-Za-z0-9._/+:-]+$/.test(value)) {
    throw new Error(`${label} must be an absolute command path without shell syntax.`);
  }
  return value;
}

function inside(root, candidate) {
  const relative = path.relative(root, candidate);
  return relative === "" || (!relative.startsWith(`..${path.sep}`) && relative !== "..");
}

function uhdVersion(output) {
  const match = String(output).match(/(?:^|\n)\s*(?:UHD(?:\s+version)?[\s:]+)?v?(\d+\.\d+[\w.+-]*)(?=\s|$)/i);
  if (!match) throw new Error("uhd_config_info returned no recognizable UHD version.");
  return match[1];
}

function deviceField(output, field) {
  const matches = [...String(output).matchAll(new RegExp(`^[ \\t]*${field}[ \\t]*:[ \\t]*(.+?)[ \\t]*$`, "gim"))];
  return matches.length === 1 ? matches[0][1] : null;
}

function numericRange(value, label) {
  if (!isObject(value) || !Number.isFinite(value.min) || !Number.isFinite(value.max) || value.min > value.max) {
    throw new Error(`${label} must contain finite min/max bounds.`);
  }
  return { min: value.min, max: value.max };
}

function validateConfig(config) {
  if (config?.format !== "fluxbench-lab-worker" || config?.version !== 1) {
    throw new Error("Worker configuration must be a fluxbench-lab-worker v1 document.");
  }
  if (config?.device?.product !== REQUIRED_PRODUCT || !safeSerial(config?.device?.serial)) {
    throw new Error(`Worker configuration must inventory one ${REQUIRED_PRODUCT} with a safe serial number.`);
  }
  if (typeof config.device.target !== "string" || !config.device.target) throw new Error("Worker device target is required.");
  if (typeof config.device.uhdProduct !== "string" || !config.device.uhdProduct) throw new Error("Worker device uhdProduct is required.");
  if (compareUhdVersion(config?.uhd?.minimumVersion, MINIMUM_UHD_VERSION) < 0) {
    throw new Error(`Worker configuration must require UHD ${MINIMUM_UHD_VERSION} or newer.`);
  }
  const commands = {
    configInfo: absoluteCommand(config?.commands?.configInfo, "commands.configInfo"),
    findDevices: absoluteCommand(config?.commands?.findDevices, "commands.findDevices"),
    imageLoader: absoluteCommand(config?.commands?.imageLoader, "commands.imageLoader"),
    capture: absoluteCommand(config?.commands?.capture, "commands.capture"),
  };
  if (!path.isAbsolute(config.reservationDirectory)) throw new Error("reservationDirectory must be absolute.");
  if (!path.isAbsolute(config.captureEvidenceDirectory)) throw new Error("captureEvidenceDirectory must be absolute.");
  if (!Number.isSafeInteger(config.maxTimeoutMs) || config.maxTimeoutMs < 1_000 || config.maxTimeoutMs > 30 * 60_000) {
    throw new Error("maxTimeoutMs must be between 1000 and 1800000 ms.");
  }
  if (!isObject(config.assets) || !Object.keys(config.assets).length) throw new Error("Worker configuration has no approved image assets.");
  for (const [id, asset] of Object.entries(config.assets)) {
    if (!/^[A-Za-z0-9._-]+$/.test(id) || !path.isAbsolute(asset?.path) || !isSha256(asset?.sha256) || asset?.target !== config.device.target) {
      throw new Error(`Worker asset ${id} is not a valid absolute, hashed image mapping for the configured target.`);
    }
  }
  if (typeof config?.recovery?.remoteAssetId !== "string" || !config.assets[config.recovery.remoteAssetId]) {
    throw new Error("Worker recovery.remoteAssetId must select an approved image asset.");
  }
  const loopback = config.commissionedLoopback;
  if (
    !isObject(loopback) ||
    typeof loopback.profileId !== "string" || !loopback.profileId ||
    typeof loopback.interfaceId !== "string" || !loopback.interfaceId ||
    !isSha256(loopback.acceptanceSha256)
  ) {
    throw new Error("Worker commissionedLoopback must identify a profile, test interface and acceptance SHA-256.");
  }
  const ranges = {};
  for (const key of ["attenuationDb", "txGainDb", "rxGainDb", "centerFrequencyHz", "sampleRateHz"]) {
    ranges[key] = numericRange(loopback[key], `commissionedLoopback.${key}`);
  }
  return { ...config, commands, commissionedLoopback: { ...loopback, ...ranges } };
}

function validateRequest(request, config) {
  if (request?.protocol !== 1 || request?.type !== "run" || typeof request?.jobId !== "string" || !request.jobId) {
    throw new Error("Worker request must be a protocol 1 run with a jobId.");
  }
  if (request?.device?.product !== REQUIRED_PRODUCT || request.device.serial !== config.device.serial || request.device.target !== config.device.target) {
    throw new Error("Requested product, serial and target do not match this commissioned worker.");
  }
  if (compareUhdVersion(request?.uhd?.minimumVersion, MINIMUM_UHD_VERSION) < 0) {
    throw new Error("Requested UHD minimum is incompatible with the worker policy.");
  }
  const asset = config.assets[request?.artifact?.remoteAssetId];
  if (!asset || asset.sha256 !== request?.artifact?.sha256) throw new Error("Requested image ID and SHA-256 do not match an operator-approved asset.");
  if (request?.test?.kind !== "attenuated-rf-loopback") throw new Error("Only the commissioned attenuated RF loopback test is supported.");
  const commissioned = config.commissionedLoopback;
  if (request.test.interfaceId !== commissioned.interfaceId) throw new Error("Requested test interface is not commissioned on this worker.");
  if (request.test.acceptanceSha256 !== commissioned.acceptanceSha256) throw new Error("Requested acceptance ranges are not the commissioned ranges.");
  const loopback = request.test.loopback;
  if (!isObject(loopback) || loopback.approved !== true || loopback.profileId !== commissioned.profileId) {
    throw new Error("Requested loopback profile is not commissioned on this worker.");
  }
  for (const key of ["attenuationDb", "txGainDb", "rxGainDb", "centerFrequencyHz", "sampleRateHz"]) {
    const value = loopback[key];
    const range = commissioned[key];
    if (!Number.isFinite(value) || value < range.min || value > range.max) {
      throw new Error(`Requested loopback ${key} is outside the commissioned range ${range.min}..${range.max}.`);
    }
  }
  const timeoutMs = request?.guards?.timeoutMs;
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1_000 || timeoutMs > config.maxTimeoutMs) {
    throw new Error(`Requested timeout must be between 1000 and ${config.maxTimeoutMs} ms.`);
  }
  return { asset, timeoutMs };
}

function appendBounded(current, chunk) {
  if (current.length >= MAX_PROCESS_OUTPUT) return current;
  return current + chunk.toString("utf8", 0, MAX_PROCESS_OUTPUT - current.length);
}

export function runCommand(command, args, { input = null, signal, timeoutMs = 60_000 } = {}) {
  return new Promise((resolve) => {
    let child;
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    let aborted = false;
    let settled = false;
    let timer;
    let killTimer;
    let closeResult;
    let terminating = false;
    let killComplete = false;
    let inputError;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearTimeout(killTimer);
      signal?.removeEventListener("abort", abort);
      resolve({ stdout, stderr, timedOut, aborted, ...result });
    };
    const kill = (signalName) => {
      if (!child) return;
      if (process.platform !== "win32" && child.pid) {
        try {
          process.kill(-child.pid, signalName);
          return;
        } catch {
          // Fall back to the direct child if group signalling is unavailable.
        }
      }
      try { child.kill(signalName); } catch { /* The process may have exited. */ }
    };
    const terminate = () => {
      if (!child || terminating) return;
      terminating = true;
      clearTimeout(timer);
      kill("SIGTERM");
      killTimer = setTimeout(() => {
        kill("SIGKILL");
        killComplete = true;
        if (closeResult) finish(closeResult);
      }, 1_000);
    };
    const abort = () => { aborted = true; terminate(); };
    if (signal?.aborted) {
      finish({ code: null, error: new Error("Command was interrupted before start.") });
      return;
    }
    try {
      child = spawn(command, args, {
        shell: false,
        detached: process.platform !== "win32",
        stdio: ["pipe", "pipe", "pipe"],
      });
    } catch (error) {
      finish({ code: null, error });
      return;
    }
    child.stdout.on("data", (chunk) => { stdout = appendBounded(stdout, chunk); });
    child.stderr.on("data", (chunk) => { stderr = appendBounded(stderr, chunk); });
    child.stdin.on("error", (error) => { inputError = error; });
    child.on("error", (error) => finish({ code: null, error }));
    child.on("close", (code, termSignal) => {
      closeResult = { code, termSignal, ...(input != null && inputError ? { error: inputError } : {}) };
      if (!terminating || killComplete) finish(closeResult);
    });
    signal?.addEventListener("abort", abort, { once: true });
    timer = setTimeout(() => { timedOut = true; terminate(); }, timeoutMs);
    timer.unref();
    child.stdin.end(input == null ? undefined : input);
  });
}

async function checkedCommand(execute, command, args, options, label) {
  const result = await execute(command, args, options);
  if (result.aborted || options.signal?.aborted) {
    const error = new Error(`${label} was interrupted.`);
    error.name = "AbortError";
    throw error;
  }
  if (result.timedOut) throw new Error(`${label} timed out.`);
  if (result.error) throw new Error(`${label} could not run: ${result.error.message}`);
  if (result.code !== 0) throw new Error(`${label} failed: ${result.stderr?.trim() || `exit ${result.code}`}`);
  return result;
}

async function hashApprovedAsset(asset) {
  const info = await stat(asset.path);
  if (!info.isFile()) throw new Error("Approved image asset is not a regular file.");
  const actual = sha256(await readFile(asset.path));
  if (actual !== asset.sha256) throw new Error("Approved image asset changed after commissioning.");
  return actual;
}

async function captureEvidence(capture, root) {
  if (!isObject(capture) || !isObject(capture.alignment) || !isObject(capture.metrics) || !Array.isArray(capture.assets)) {
    throw new Error("Capture command returned an invalid capture document.");
  }
  const canonicalRoot = await realpath(root);
  const assets = [];
  const ids = new Set();
  let totalBytes = 0;
  for (const entry of capture.assets) {
    if (typeof entry?.id !== "string" || !entry.id || ids.has(entry.id) || typeof entry?.path !== "string" || !path.isAbsolute(entry.path)) {
      throw new Error("Capture evidence entries require unique IDs and absolute paths.");
    }
    ids.add(entry.id);
    const file = await realpath(entry.path);
    if (!inside(canonicalRoot, file)) throw new Error(`Capture evidence ${entry.id} is outside the commissioned evidence directory.`);
    const info = await stat(file);
    if (!info.isFile() || info.size === 0) throw new Error(`Capture evidence ${entry.id} must be a non-empty regular file.`);
    if (totalBytes + info.size > MAX_CAPTURE_BYTES) throw new Error(`Capture evidence exceeds the ${MAX_CAPTURE_BYTES}-byte protocol limit.`);
    const data = await readFile(file);
    totalBytes += data.length;
    if (totalBytes > MAX_CAPTURE_BYTES) throw new Error(`Capture evidence exceeds the ${MAX_CAPTURE_BYTES}-byte protocol limit.`);
    const filename = path.basename(file);
    assets.push({
      id: entry.id,
      filename,
      mediaType: typeof entry.mediaType === "string" ? entry.mediaType : "application/octet-stream",
      bytes: data.length,
      sha256: sha256(data),
      dataBase64: data.toString("base64"),
    });
  }
  return {
    alignment: structuredClone(capture.alignment),
    lostSamples: capture.lostSamples,
    metrics: structuredClone(capture.metrics),
    assets,
  };
}

async function loadImage(config, asset, execute, signal, timeoutMs, onVerified) {
  await hashApprovedAsset(asset);
  signal?.throwIfAborted();
  onVerified?.();
  const args = [
    `--args=type=b200,serial=${config.device.serial}`,
    `--fpga-path=${asset.path}`,
  ];
  return checkedCommand(execute, config.commands.imageLoader, args, { signal, timeoutMs }, "UHD image loader");
}

export async function runWorkerJob(request, options = {}) {
  let config;
  try {
    config = validateConfig(options.config);
  } catch (error) {
    return { status: "error", diagnostics: [error.message] };
  }
  const execute = options.runCommand || runCommand;
  const observerErrors = [];
  const emit = (stage, detail = {}) => {
    const event = { protocol: 1, type: "event", jobId: request?.jobId, sequence: ++emit.sequence, stage, ...detail };
    try {
      options.onEvent?.(event);
    } catch (error) {
      observerErrors.push(`Worker event observer failed at ${stage}: ${error instanceof Error ? error.message : String(error)}`);
    }
  };
  emit.sequence = 0;
  let selected;
  try {
    selected = validateRequest(request, config);
  } catch (error) {
    emit("request-rejected", { reason: error.message });
    return { status: "unavailable", diagnostics: [error.message] };
  }

  await mkdir(config.reservationDirectory, { recursive: true });
  const lockPath = path.join(config.reservationDirectory, `b206mini-i-${config.device.serial}.lock`);
  try {
    await mkdir(lockPath);
  } catch (error) {
    if (error.code === "EEXIST") {
      emit("reservation-rejected", { reason: "device-busy" });
      return { status: "unavailable", diagnostics: [`Device ${config.device.serial} is already reserved.`] };
    }
    return { status: "error", diagnostics: [`Could not reserve device: ${error.message}`] };
  }

  emit("reserved", { serial: config.device.serial });
  const controller = new AbortController();
  const abort = () => controller.abort(options.signal?.reason);
  options.signal?.addEventListener("abort", abort, { once: true });
  if (options.signal?.aborted) abort();
  const timer = setTimeout(() => controller.abort(new Error("Worker job timed out.")), selected.timeoutMs);
  timer.unref();
  let identity = null;
  let artifact = null;
  let capture = null;
  let cleanup = { restored: false };
  let resultStatus = "error";
  const diagnostics = observerErrors;
  let interrupted = false;
  let recoveryRequired = false;
  let reservationReleased = false;
  const recoveryAsset = config.assets[config.recovery.remoteAssetId];

  try {
    controller.signal.throwIfAborted();
    const versionResult = await checkedCommand(execute, config.commands.configInfo, ["--version"], { signal: controller.signal, timeoutMs: 15_000 }, "UHD version check");
    const actualVersion = uhdVersion(versionResult.stdout);
    if (compareUhdVersion(actualVersion, config.uhd.minimumVersion) < 0 || compareUhdVersion(actualVersion, request.uhd.minimumVersion) < 0) {
      throw new Error(`Worker UHD ${actualVersion} does not meet worker ${config.uhd.minimumVersion} and request ${request.uhd.minimumVersion} minima.`);
    }
    const findResult = await checkedCommand(
      execute,
      config.commands.findDevices,
      [`--args=serial=${config.device.serial}`],
      { signal: controller.signal, timeoutMs: 30_000 },
      "UHD device discovery",
    );
    const addresses = String(findResult.stdout).match(/^[ \t]*Device Address:[ \t]*$/gim) ?? [];
    if (addresses.length > 1) throw new Error("UHD discovery returned multiple device addresses.");
    const actualSerial = deviceField(findResult.stdout, "serial");
    const actualProduct = deviceField(findResult.stdout, "product");
    if (actualSerial !== config.device.serial || actualProduct !== config.device.uhdProduct) {
      throw new Error(`UHD discovered ${actualProduct || "unknown product"}/${actualSerial || "unknown serial"}, not the commissioned device.`);
    }
    identity = { product: REQUIRED_PRODUCT, serial: actualSerial, target: config.device.target, uhdVersion: actualVersion, uhdProduct: actualProduct };
    emit("identified", identity);

    await hashApprovedAsset(recoveryAsset);
    const loader = await loadImage(config, selected.asset, execute, controller.signal, 90_000, () => {
      emit("artifact-verified", { sha256: selected.asset.sha256 });
      controller.signal.throwIfAborted();
      recoveryRequired = true;
    });
    artifact = { sha256: selected.asset.sha256, loaderEvidenceSha256: sha256(`${loader.stdout}\n${loader.stderr}`) };
    emit("image-loaded", { sha256: selected.asset.sha256, loaderEvidenceSha256: artifact.loaderEvidenceSha256 });

    emit("capture-started", { interfaceId: request.test.interfaceId, profileId: request.test.loopback.profileId });
    const captureResult = await checkedCommand(
      execute,
      config.commands.capture,
      [],
      {
        signal: controller.signal,
        timeoutMs: selected.timeoutMs,
        input: `${JSON.stringify({
          protocol: 1,
          jobId: request.jobId,
          device: identity,
          artifact: { path: selected.asset.path, sha256: selected.asset.sha256 },
          evidenceDirectory: config.captureEvidenceDirectory,
          test: request.test,
        })}\n`,
      },
      "Commissioned capture",
    );
    let rawCapture;
    try {
      rawCapture = JSON.parse(captureResult.stdout);
    } catch (error) {
      throw new Error(`Capture command returned invalid JSON: ${error.message}`);
    }
    capture = await captureEvidence(rawCapture, config.captureEvidenceDirectory);
    if (typeof rawCapture.deviceBuildId === "string" && rawCapture.deviceBuildId) artifact.deviceBuildId = rawCapture.deviceBuildId;
    emit("capture-complete", { assetCount: capture.assets.length, deviceBuildId: artifact.deviceBuildId || null });
    resultStatus = "completed";
  } catch (error) {
    interrupted = error?.name === "AbortError" || controller.signal.aborted;
    diagnostics.push(error instanceof Error ? error.message : String(error));
    if (!recoveryRequired) emit("preflight-failed", { reason: diagnostics.at(-1), interrupted });
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener("abort", abort);
    if (recoveryRequired) {
      try {
        emit("recovering", { reason: resultStatus === "completed" ? "completed" : interrupted ? "interrupted" : "error" });
        const recovered = await loadImage(config, recoveryAsset, execute, undefined, 90_000);
        cleanup = { restored: true, imageSha256: recoveryAsset.sha256, loaderEvidenceSha256: sha256(`${recovered.stdout}\n${recovered.stderr}`) };
        emit("restored", { sha256: recoveryAsset.sha256 });
      } catch (error) {
        cleanup = { restored: false, quarantined: true };
        diagnostics.push(`Recovery failed: ${error.message}`);
        diagnostics.push(`Device ${config.device.serial} remains quarantined and reserved for operator recovery.`);
        emit("recovery-failed", { reason: error.message });
        emit("quarantined", { serial: config.device.serial });
        resultStatus = "error";
      }
    } else {
      cleanup = { restored: false, notRequired: true };
    }
    if (!recoveryRequired || cleanup.restored) {
      try {
        await rmdir(lockPath);
        reservationReleased = true;
        emit("released", { serial: config.device.serial });
      } catch (error) {
        diagnostics.push(`Reservation release failed: ${error.message}`);
        emit("release-failed", { reason: error.message });
        resultStatus = "error";
      }
    }
  }
  return {
    status: resultStatus,
    interrupted,
    identity,
    artifact,
    reservation: { acquired: true, released: reservationReleased },
    cleanup,
    capture,
    diagnostics,
  };
}

async function readRequest(stream) {
  let input = "";
  for await (const chunk of stream) {
    input += chunk.toString("utf8");
    if (Buffer.byteLength(input) > MAX_MESSAGE_BYTES) throw new Error("Worker request exceeds the protocol size limit.");
  }
  const lines = input.split(/\r?\n/).filter((line) => line.trim());
  if (lines.length !== 1) throw new Error("Worker expects exactly one JSON request line.");
  return JSON.parse(lines[0]);
}

export async function main({ stdin = process.stdin, stdout = process.stdout, stderr = process.stderr, env = process.env, args = process.argv.slice(2) } = {}) {
  let request = null;
  const controller = new AbortController();
  const interrupt = () => controller.abort(new Error("Worker received a termination signal."));
  process.once("SIGINT", interrupt);
  process.once("SIGTERM", interrupt);
  process.once("SIGHUP", interrupt);
  stdout.on?.("error", interrupt);
  try {
    if (args.length !== 2 || args[0] !== "--protocol" || args[1] !== "1") {
      throw new Error("Worker must be invoked with exactly --protocol 1.");
    }
    request = await readRequest(stdin);
    const configPath = env.FLUXBENCH_LAB_WORKER_CONFIG || "/etc/fluxbench/lab-worker.json";
    const config = JSON.parse(await readFile(configPath, "utf8"));
    const result = await runWorkerJob(request, {
      config,
      signal: controller.signal,
      onEvent(event) { stdout.write(`${JSON.stringify(event)}\n`); },
    });
    stdout.write(`${JSON.stringify({ protocol: 1, type: "result", jobId: request.jobId, ...result })}\n`);
    return result.status === "completed" ? 0 : 2;
  } catch (error) {
    const result = { protocol: 1, type: "result", jobId: request?.jobId || null, status: "error", diagnostics: [error.message] };
    stdout.write(`${JSON.stringify(result)}\n`);
    stderr.write(`${error.message}\n`);
    return 2;
  } finally {
    process.off("SIGINT", interrupt);
    process.off("SIGTERM", interrupt);
    process.off("SIGHUP", interrupt);
    stdout.off?.("error", interrupt);
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  process.exitCode = await main();
}
