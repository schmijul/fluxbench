import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { parseProject } from "../../dist/project/codec.js";
import { runSil } from "../../native/sil/run.mjs";

const workspace = path.resolve(new URL("../..", import.meta.url).pathname);
const runIntegration = process.env.FLUXBENCH_RUN_SIL_INTEGRATION === "1";

async function loadProject(relativePath) {
  return parseProject(await readFile(path.join(workspace, relativePath), "utf8"));
}

test("real Arduino CLI and avr8js execute Python, C++, and wrong-pin fixtures", {
  skip: runIntegration ? false : "set FLUXBENCH_RUN_SIL_INTEGRATION=1 with the pinned Arduino toolchain installed",
  timeout: 180_000,
}, async (t) => {
  const scratch = await mkdtemp(path.join(tmpdir(), "fluxbench-sil-test-"));
  t.after(() => rm(scratch, { recursive: true, force: true }));

  const execute = async (fixture, outputName) => {
    const projectPath = path.join(workspace, fixture);
    const project = await loadProject(fixture);
    return runSil(project, { workspace, projectPath, outDir: path.join(scratch, outputName) });
  };
  let pythonReport;

  await t.test("project-embedded firmware passes through the Python host", async () => {
    const report = await execute("examples/gpio/uno-b200mini-good.fluxbench.json", "python-good");
    pythonReport = report;
    assert.equal(report.status, "passed", report.diagnostics.join("\n"));
    assert.equal(report.tools.host, "python");
    assert.deepEqual({ ...report.tools, hostVersion: undefined }, {
      arduinoCli: "1.3.1",
      arduinoCore: "arduino:avr@1.8.6",
      avr8js: "0.21.1",
      host: "python",
      hostVersion: undefined,
    });
    assert.match(report.tools.hostVersion, /^Python 3\./);
    assert.equal(report.artifact.source, "project:scripts.uno");
    assert.ok(report.artifact.sha256.match(/^[0-9a-f]{64}$/));
    assert.deepEqual(report.artifacts.map((artifact) => artifact.role), ["firmware-hex", "tools-manifest"]);
    assert.ok(report.artifacts.every((artifact) => !path.isAbsolute(artifact.path) && artifact.bytes > 0));
    assert.ok(report.trace.some((event) => event.signal === "usrp.pin.FP0.1" && event.value === 1));
    assert.ok(report.checks.every((check) => check.passed));
  });

  await t.test("a local sketch directory passes through the compiled C++ host", async () => {
    const report = await execute("examples/gpio/uno-b200mini-good-cpp.fluxbench.json", "cpp-good");
    assert.equal(report.status, "passed", report.diagnostics.join("\n"));
    assert.equal(report.tools.host, "cpp");
    assert.match(report.tools.hostVersion, /(?:g\+\+|clang)/i);
    assert.equal(report.artifact.source, "examples/gpio/firmware/handshake_good");
    assert.ok(report.checks.every((check) => check.passed));
    assert.deepEqual(report.trace, pythonReport.trace, "Python and C++ hosts must produce the same normalized GPIO trace");

    const manifest = JSON.parse(await readFile(path.join(scratch, "cpp-good", "sil-tools.json"), "utf8"));
    assert.match(manifest.inputs["examples/gpio/firmware/handshake_good"], /^[0-9a-f]{64}$/);
  });

  await t.test("firmware on D6 fails the D7 acknowledgment deadline", async () => {
    const report = await execute("examples/gpio/uno-b200mini-wrong-pin.fluxbench.json", "wrong-pin");
    assert.equal(report.status, "failed");
    assert.equal(report.firstMismatch.id, "sil-handshake-ack");
    assert.equal(report.firstMismatch.signal, "usrp.pin.FP0.1");
    assert.equal(report.firstMismatch.actual, 0);
    assert.ok(report.diagnostics.some((message) => message.includes("Acknowledgment was not observed")));
    assert.ok(report.trace.every((event) => event.signal !== "uno.pin.D7" || event.value !== 1));
  });
});
