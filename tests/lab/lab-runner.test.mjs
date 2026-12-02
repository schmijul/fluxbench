import assert from "node:assert/strict";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { FixtureLabTransport } from "../../native/lab/fixture-transport.mjs";
import { runLab } from "../../native/lab/run.mjs";

const workspace = path.resolve(new URL("../..", import.meta.url).pathname);
const projectPath = "examples/lab/b206mini-i-pending.fluxbench.json";

async function json(relative) {
  return JSON.parse(await readFile(path.join(workspace, relative), "utf8"));
}

async function output(label) {
  return mkdtemp(path.join(tmpdir(), `fluxbench-lab-${label}-`));
}

async function inputs(overrides = {}) {
  const [project, profile, fixture] = await Promise.all([
    json(projectPath),
    json("examples/lab/operator-profile.fixture.json"),
    json("examples/lab/fixture.json"),
  ]);
  Object.assign(fixture, overrides.fixture);
  Object.assign(profile, overrides.profile);
  return { project, profile, fixture };
}

async function runFixture(overrides = {}, transportOptions = {}) {
  const { project, profile, fixture } = await inputs(overrides);
  return runLab(project, {
    workspace,
    projectPath,
    outDir: await output("fixture"),
    labConfig: {
      enabled: true,
      profile,
      transport: new FixtureLabTransport(fixture, transportOptions),
      timeoutMs: overrides.timeoutMs,
    },
  });
}

test("the public lab fixture exercises every comparator but remains pending", async () => {
  const report = await runFixture();
  assert.equal(report.status, "pending", JSON.stringify(report.diagnostics));
  assert.equal(report.physicalEvidence, "pending");
  assert.equal(report.checks.length, 15);
  assert.ok(report.checks.every((check) => check.passed));
  assert.equal(report.evidence.identity.serial, "FIXTURE-B206-001");
  assert.equal(report.evidence.deviceBuildId, "synthetic-fixture-build-id");
  assert.match(report.evidence.loaderEvidenceSha256, /^[0-9a-f]{64}$/);
  assert.equal(report.artifacts.length, 1);
  assert.equal(report.artifacts[0].role, "lab-capture");
  assert.equal(report.artifacts[0].sha256, report.evidence.capture.assets[0].sha256);
  assert.equal(report.artifacts[0].sha256, "f7d08f0322e64c7469fc46d8937a0de706a473bd7429796de4dcca97a199ce0c");
  assert.equal(report.artifacts[0].bytes, 88);
  assert.match(report.artifacts[0].path, /^lab-capture\//);
  assert.ok(report.trace.some((event) => event.value === "released"));
  assert.match(report.diagnostics.join("\n"), /no physical-hardware pass is claimed/i);
});

test("no operator-selected lab is unavailable and cannot claim a pass", async () => {
  const { project } = await inputs();
  const report = await runLab(project, { workspace, projectPath });
  assert.equal(report.status, "unavailable");
  assert.equal(report.physicalEvidence, "pending");
  assert.equal(report.checks.length, 0);
});

test("UHD 4.8 is rejected even though its major version matches", async () => {
  const report = await runFixture({ fixture: { uhdVersion: "4.8.2" } });
  assert.equal(report.status, "unavailable");
  assert.match(report.diagnostics.join("\n"), /older than 4\.9\.0/);
  assert.equal(report.physicalEvidence, "pending");
});

test("an image mismatch fails before capture and retains release evidence", async () => {
  const report = await runFixture({ fixture: { imageSha256: "0".repeat(64) } });
  assert.equal(report.status, "failed");
  assert.equal(report.firstMismatch.id, "image-sha256");
  assert.equal(report.checks.find((check) => check.id === "device-released").passed, true);
  assert.equal(report.physicalEvidence, "pending");
});

test("the comparator names the first synthetic measurement outside acceptance", async () => {
  const { fixture } = await inputs();
  fixture.capture.metrics.gainDb = 7;
  const report = await runFixture({ fixture });
  assert.equal(report.status, "failed");
  assert.equal(report.firstMismatch.id, "metric-gain");
  assert.deepEqual(report.firstMismatch.expected, { min: 5.7, max: 6.3, unit: "dB" });
  assert.equal(report.physicalEvidence, "pending");
});

test("fixture transport enforces the commissioned attenuation envelope", async () => {
  const { profile } = await inputs();
  profile.loopback.attenuationDb = 20;
  const report = await runFixture({ profile });
  assert.equal(report.status, "unavailable");
  assert.match(report.diagnostics.join("\n"), /commissioned profile/);
});

test("a second fixture job cannot reserve the selected serial", async () => {
  const firstInputs = await inputs();
  const secondInputs = await inputs();
  const first = runLab(firstInputs.project, {
    workspace,
    projectPath,
    outDir: await output("reservation-first"),
    labConfig: {
      enabled: true,
      profile: firstInputs.profile,
      transport: new FixtureLabTransport(firstInputs.fixture, { delayMs: 100 }),
    },
  });
  await new Promise((resolve) => setTimeout(resolve, 25));
  const second = await runLab(secondInputs.project, {
    workspace,
    projectPath,
    outDir: await output("reservation-second"),
    labConfig: {
      enabled: true,
      profile: secondInputs.profile,
      transport: new FixtureLabTransport(secondInputs.fixture),
    },
  });
  assert.equal(second.status, "unavailable");
  assert.match(second.diagnostics.join("\n"), /already reserved/);
  assert.equal((await first).status, "pending");
});

test("interruption produces recovery and release events without a hardware claim", async () => {
  const { project, profile, fixture } = await inputs();
  const controller = new AbortController();
  const promise = runLab(project, {
    workspace,
    projectPath,
    signal: controller.signal,
    labConfig: {
      enabled: true,
      profile,
      transport: new FixtureLabTransport(fixture, { delayMs: 1_000 }),
    },
  });
  setTimeout(() => controller.abort(new Error("test interruption")), 25);
  const report = await promise;
  assert.equal(report.status, "error");
  assert.equal(report.physicalEvidence, "pending");
  assert.ok(report.trace.some((event) => event.value === "recovering"));
  assert.ok(report.trace.some((event) => event.value === "restored"));
  assert.ok(report.trace.some((event) => event.value === "released"));
});
