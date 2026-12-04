import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, mkdir, rm, stat, writeFile, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { runCommand, runWorkerJob } from "../../native/lab/worker.mjs";

const digest = (value) => createHash("sha256").update(value).digest("hex");

async function setup(t) {
  const root = await mkdtemp(path.join(tmpdir(), "fluxbench-lab-worker-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const candidate = path.join(root, "candidate.bin");
  const recovery = path.join(root, "recovery.bin");
  const evidenceDirectory = path.join(root, "evidence");
  const evidence = path.join(evidenceDirectory, "capture.iq");
  await mkdir(evidenceDirectory);
  await writeFile(candidate, "candidate image\n");
  await writeFile(recovery, "known recovery image\n");
  await writeFile(evidence, "measured bytes fixture\n");
  const acceptanceSha256 = digest("acceptance");
  const config = {
    format: "fluxbench-lab-worker",
    version: 1,
    device: { product: "B206mini-i", serial: "TEST123", target: "b200", uhdProduct: "B206mini" },
    uhd: { minimumVersion: "4.9.0" },
    commands: {
      configInfo: "/usr/bin/uhd_config_info",
      findDevices: "/usr/bin/uhd_find_devices",
      imageLoader: "/usr/bin/uhd_image_loader",
      capture: "/usr/local/bin/fluxbench-capture",
    },
    reservationDirectory: path.join(root, "locks"),
    captureEvidenceDirectory: evidenceDirectory,
    maxTimeoutMs: 10_000,
    assets: {
      candidate: { path: candidate, sha256: digest("candidate image\n"), target: "b200" },
      recovery: { path: recovery, sha256: digest("known recovery image\n"), target: "b200" },
    },
    recovery: { remoteAssetId: "recovery" },
    commissionedLoopback: {
      profileId: "bench-v1",
      interfaceId: "test-v1",
      acceptanceSha256,
      attenuationDb: { min: 39, max: 41 },
      txGainDb: { min: 0, max: 0 },
      rxGainDb: { min: 14, max: 16 },
      centerFrequencyHz: { min: 914000000, max: 916000000 },
      sampleRateHz: { min: 1000000, max: 1000000 },
    },
  };
  const request = {
    protocol: 1,
    type: "run",
    jobId: "job-1",
    device: { product: "B206mini-i", serial: "TEST123", target: "b200" },
    uhd: { minimumVersion: "4.9.0" },
    artifact: { sha256: config.assets.candidate.sha256, remoteAssetId: "candidate" },
    test: {
      kind: "attenuated-rf-loopback",
      interfaceId: "test-v1",
      acceptanceSha256,
      loopback: {
        approved: true,
        profileId: "bench-v1",
        attenuationDb: 40,
        txGainDb: 0,
        rxGainDb: 15,
        centerFrequencyHz: 915000000,
        sampleRateHz: 1000000,
      },
    },
    guards: { timeoutMs: 5_000 },
  };
  return { config, request, evidence };
}

function successfulExecutor(evidence, calls) {
  return async (command, args, options = {}) => {
    calls.push({ command, args, input: options.input || null });
    if (command.endsWith("uhd_config_info")) return { code: 0, stdout: "UHD 4.9.1.0\n", stderr: "" };
    if (command.endsWith("uhd_find_devices")) return { code: 0, stdout: "Device Address:\n    serial: TEST123\n    product: B206mini\n", stderr: "" };
    if (command.endsWith("uhd_image_loader")) return { code: 0, stdout: `loaded ${args[1]}\n`, stderr: "" };
    if (command.endsWith("fluxbench-capture")) {
      return {
        code: 0,
        stdout: JSON.stringify({
          deviceBuildId: "real-design-build-id",
          alignment: { score: 0.999, offsetSamples: 64 },
          lostSamples: 0,
          metrics: { gainDb: 6.01 },
          assets: [{ id: "capture", path: evidence }],
        }),
        stderr: "",
      };
    }
    throw new Error(`unexpected command ${command}`);
  };
}

test("worker verifies UHD and device identity, hashes evidence, restores, and releases", async (t) => {
  const { config, request, evidence } = await setup(t);
  const calls = [];
  const events = [];
  const result = await runWorkerJob(request, {
    config,
    runCommand: successfulExecutor(evidence, calls),
    onEvent(event) { events.push(event); },
  });
  assert.equal(result.status, "completed", result.diagnostics.join("\n"));
  assert.equal(result.identity.product, "B206mini-i");
  assert.equal(result.identity.serial, "TEST123");
  assert.equal(result.identity.uhdVersion, "4.9.1.0");
  assert.equal(result.artifact.deviceBuildId, "real-design-build-id");
  assert.match(result.artifact.loaderEvidenceSha256, /^[0-9a-f]{64}$/);
  assert.equal(result.capture.assets.length, 1);
  assert.equal(result.capture.assets[0].id, "capture");
  assert.equal(result.capture.assets[0].sha256, digest("measured bytes fixture\n"));
  assert.equal(Buffer.from(result.capture.assets[0].dataBase64, "base64").toString(), "measured bytes fixture\n");
  assert.deepEqual(result.reservation, { acquired: true, released: true });
  assert.equal(result.cleanup.restored, true);
  assert.equal(calls.filter((call) => call.command.endsWith("uhd_image_loader")).length, 2);
  assert.deepEqual(events.map((event) => event.stage), [
    "reserved", "identified", "artifact-verified", "image-loaded", "capture-started", "capture-complete", "recovering", "restored", "released",
  ]);
  const captureInput = JSON.parse(calls.find((call) => call.command.endsWith("fluxbench-capture")).input);
  assert.deepEqual(captureInput.test, request.test);
  assert.deepEqual(captureInput.device, result.identity);
  assert.deepEqual(captureInput.artifact, { path: config.assets.candidate.path, sha256: config.assets.candidate.sha256 });
  assert.equal(captureInput.evidenceDirectory, config.captureEvidenceDirectory);
});

test("throwing event observers are diagnosed without stranding the reservation", async (t) => {
  const { config, request, evidence } = await setup(t);
  const result = await runWorkerJob(request, {
    config,
    runCommand: successfulExecutor(evidence, []),
    onEvent(event) { if (event.stage === "reserved") throw new Error("observer unavailable"); },
  });
  assert.equal(result.status, "completed", result.diagnostics.join("\n"));
  assert.equal(result.reservation.released, true);
  assert.ok(result.diagnostics.some((message) => /observer failed at reserved: observer unavailable/.test(message)));
  await assert.rejects(stat(path.join(config.reservationDirectory, "b206mini-i-TEST123.lock")), { code: "ENOENT" });
});

test("runCommand cancellation kills POSIX descendants before returning", { skip: process.platform === "win32" }, async (t) => {
  const root = await mkdtemp(path.join(tmpdir(), "fluxbench-process-group-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const pidFile = path.join(root, "descendant.pid");
  const marker = path.join(root, "descendant-ran");
  const source = `
    const { spawn } = require("node:child_process");
    const fs = require("node:fs");
    const descendant = spawn(process.execPath, ["-e", ${JSON.stringify(`const fs=require('node:fs');setInterval(()=>fs.appendFileSync(${JSON.stringify(marker)},'x'),10);`)}], { stdio: "ignore" });
    fs.writeFileSync(${JSON.stringify(pidFile)}, String(descendant.pid));
    setInterval(() => {}, 1000);
  `;
  const controller = new AbortController();
  const running = runCommand(process.execPath, ["-e", source], { signal: controller.signal, timeoutMs: 10_000 });
  let descendantPid;
  for (let attempt = 0; attempt < 100; attempt += 1) {
    try { descendantPid = Number(await readFile(pidFile, "utf8")); break; } catch { await new Promise((resolve) => setTimeout(resolve, 10)); }
  }
  assert.ok(Number.isInteger(descendantPid), "descendant started");
  controller.abort();
  const result = await running;
  assert.equal(result.aborted, true);
  const sizeAfterExit = await stat(marker).then((info) => info.size).catch(() => 0);
  await new Promise((resolve) => setTimeout(resolve, 80));
  const sizeLater = await stat(marker).then((info) => info.size).catch(() => 0);
  assert.equal(sizeLater, sizeAfterExit, "descendant stopped writing before cancellation returned");
});

test("worker rejects loopback settings outside commissioned attenuation before commands run", async (t) => {
  const { config, request } = await setup(t);
  request.test.loopback.attenuationDb = 20;
  let called = false;
  const result = await runWorkerJob(request, {
    config,
    runCommand: async () => { called = true; },
  });
  assert.equal(result.status, "unavailable");
  assert.match(result.diagnostics[0], /attenuationDb.*outside/);
  assert.equal(called, false);
});

test("worker rejects a mismatched interface, acceptance digest or approved image digest before commands run", async (t) => {
  const { config, request } = await setup(t);
  const cases = [
    { fields: { test: { ...request.test, interfaceId: "other-v1" } }, diagnostic: /interface is not commissioned/ },
    { fields: { test: { ...request.test, acceptanceSha256: "0".repeat(64) } }, diagnostic: /acceptance ranges are not the commissioned ranges/ },
    { fields: { artifact: { ...request.artifact, sha256: "0".repeat(64) } }, diagnostic: /SHA-256 do not match an operator-approved asset/ },
  ];
  for (const { fields, diagnostic } of cases) {
    let called = false;
    const result = await runWorkerJob({ ...request, ...fields }, {
      config,
      runCommand: async () => { called = true; },
    });
    assert.equal(result.status, "unavailable");
    assert.match(result.diagnostics[0], diagnostic);
    assert.equal(called, false);
  }
});

test("worker compares all four numeric parts of both UHD minimum versions before loading images", async (t) => {
  const { config, request, evidence } = await setup(t);
  request.uhd.minimumVersion = "4.9.1.1";
  const calls = [];
  const result = await runWorkerJob(request, { config, runCommand: successfulExecutor(evidence, calls) });
  assert.equal(result.status, "error");
  assert.match(result.diagnostics[0], /Worker UHD 4\.9\.1\.0 .* request 4\.9\.1\.1/);
  assert.deepEqual(result.cleanup, { restored: false, notRequired: true });
  assert.deepEqual(calls.map((call) => call.command), [config.commands.configInfo]);
});

test("worker rejects the wrong discovered serial without touching hardware", async (t) => {
  const { config, request, evidence } = await setup(t);
  const calls = [];
  const base = successfulExecutor(evidence, calls);
  const result = await runWorkerJob(request, {
    config,
    runCommand: async (command, args, options) => {
      if (command.endsWith("uhd_find_devices")) {
        calls.push({ command, args });
        return { code: 0, stdout: "serial: OTHER\nproduct: B206mini\n", stderr: "" };
      }
      return base(command, args, options);
    },
  });
  assert.equal(result.status, "error");
  assert.match(result.diagnostics[0], /not the commissioned device/);
  assert.equal(result.cleanup.notRequired, true);
  assert.equal(result.reservation.released, true);
  assert.equal(calls.some((call) => call.command.endsWith("uhd_image_loader")), false);
});

test("worker rejects a changed recovery image before dispatching the candidate", async (t) => {
  const { config, request, evidence } = await setup(t);
  await writeFile(config.assets.recovery.path, "changed recovery\n");
  const calls = [];
  const result = await runWorkerJob(request, { config, runCommand: successfulExecutor(evidence, calls) });
  assert.equal(result.status, "error");
  assert.match(result.diagnostics[0], /asset changed after commissioning/);
  assert.deepEqual(result.cleanup, { restored: false, notRequired: true });
  assert.equal(result.reservation.released, true);
  assert.equal(calls.some((call) => call.command === config.commands.imageLoader), false);
});

test("worker cancellation after verification but before candidate dispatch releases without writing images", async (t) => {
  const { config, request, evidence } = await setup(t);
  const calls = [];
  const controller = new AbortController();
  const result = await runWorkerJob(request, {
    config,
    signal: controller.signal,
    runCommand: successfulExecutor(evidence, calls),
    onEvent(event) {
      if (event.stage === "artifact-verified") controller.abort();
    },
  });
  assert.equal(result.status, "error");
  assert.equal(result.interrupted, true);
  assert.equal(result.cleanup.notRequired, true);
  assert.equal(result.reservation.released, true);
  assert.equal(calls.some((call) => call.command === config.commands.imageLoader), false);
});

test("worker interruption aborts capture, restores the recovery image, and releases", async (t) => {
  const { config, request, evidence } = await setup(t);
  const controller = new AbortController();
  const calls = [];
  const base = successfulExecutor(evidence, calls);
  const events = [];
  const result = await runWorkerJob(request, {
    config,
    signal: controller.signal,
    onEvent(event) {
      events.push(event);
      if (event.stage === "capture-started") controller.abort(new Error("fixture disconnect"));
    },
    runCommand: async (command, args, options) => {
      if (command.endsWith("fluxbench-capture")) return { code: null, stdout: "", stderr: "", aborted: true };
      return base(command, args, options);
    },
  });
  assert.equal(result.status, "error");
  assert.equal(result.interrupted, true);
  assert.equal(result.cleanup.restored, true);
  assert.equal(result.reservation.released, true);
  assert.ok(events.some((event) => event.stage === "recovering"));
  assert.ok(events.some((event) => event.stage === "restored"));
  assert.equal(events.at(-1).stage, "released");
});

test("worker reservation is atomic across concurrent jobs", async (t) => {
  const { config, request, evidence } = await setup(t);
  const calls = [];
  const base = successfulExecutor(evidence, calls);
  let releaseCapture;
  const heldCapture = new Promise((resolve) => { releaseCapture = resolve; });
  const first = runWorkerJob(request, {
    config,
    runCommand: async (command, args, options) => {
      if (command.endsWith("fluxbench-capture")) {
        await heldCapture;
      }
      return base(command, args, options);
    },
  });
  while (!calls.some((call) => call.command.endsWith("uhd_image_loader"))) await new Promise((resolve) => setImmediate(resolve));
  const second = await runWorkerJob({ ...request, jobId: "job-2" }, { config, runCommand: base });
  assert.equal(second.status, "unavailable");
  assert.match(second.diagnostics[0], /already reserved/);
  releaseCapture();
  assert.equal((await first).status, "completed");
});

test("an unsuccessful recovery quarantines the device and blocks further jobs", async (t) => {
  const { config, request, evidence } = await setup(t);
  const calls = [];
  const events = [];
  const base = successfulExecutor(evidence, calls);
  const result = await runWorkerJob(request, {
    config,
    onEvent(event) { events.push(event.stage); },
    runCommand: async (command, args, options) => {
      if (command === config.commands.imageLoader && args.includes(`--fpga-path=${config.assets.recovery.path}`)) {
        return { code: 1, stderr: "recovery failed in fixture" };
      }
      return base(command, args, options);
    },
  });
  assert.equal(result.status, "error");
  assert.deepEqual(result.cleanup, { restored: false, quarantined: true });
  assert.equal(result.reservation.released, false);
  assert.equal(events.at(-1), "quarantined");
  assert.ok((await stat(path.join(config.reservationDirectory, "b206mini-i-TEST123.lock"))).isDirectory());
  const callCount = calls.length;
  const next = await runWorkerJob({ ...request, jobId: "job-after-failed-recovery" }, { config, runCommand: base });
  assert.equal(next.status, "unavailable");
  assert.match(next.diagnostics[0], /already reserved/);
  assert.equal(calls.length, callCount);
});
