import test from "node:test";
import assert from "node:assert/strict";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { parseProject } from "../../dist/project/codec.js";
import { executeVerification } from "../../cli/verification.mjs";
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

  const execute = async (fixture, outputName, edit = () => {}) => {
    const projectPath = path.join(workspace, fixture);
    const project = await loadProject(fixture);
    edit(project);
    return runSil(project, { workspace, projectPath, outDir: path.join(scratch, outputName) });
  };
  let pythonReport;
  const pythonFixture = "examples/gpio/uno-b200mini-good.fluxbench.json";

  await t.test("project-embedded firmware passes through the Python host", async () => {
    const report = await execute(pythonFixture, "python-good");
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
    assert.ok(report.hostEndCycles < 32_000);
    assert.ok(report.simulatedThroughCycles >= 32_000);
    assert.ok(report.simulatedThroughCycles > report.trace.at(-1).time, "the trace's last transition is not the clock horizon");
  });

  for (const [ending, finishPulse, unoResult] of [
    ["drives LOW", "PORTD &= ~_BV(PD7);", 0],
    ["releases D7", "pinMode(7, INPUT);", null],
  ]) {
    await t.test(`a short compiled ACK pulse passes the host handshake but reads LOW at 2 ms after it ${ending}`, async () => {
      const report = await execute(pythonFixture, `python-pulse-${unoResult}`, (project) => {
        project.scripts.uno = `
#include <util/delay.h>
void setup() {
  DDRD |= _BV(PD7);
  while (!(PIND & _BV(PD2))) {}
  PORTD |= _BV(PD7);
  _delay_us(80);
  ${finishPulse}
}
void loop() {}
`;
      });
      assert.equal(report.status, "failed", report.diagnostics.join("\n"));
      assert.equal(report.checks[0].id, "sil-handshake-ack");
      assert.equal(report.checks[0].passed, true);
      assert.equal(report.firstMismatch.id, "ack-high");
      assert.equal(report.firstMismatch.actual, 0);
      assert.ok(report.hostEndCycles < 32_000);
      assert.ok(report.simulatedThroughCycles >= 32_000);
      const ack = report.trace.filter((event) => event.signal === "usrp.pin.FP0.1");
      assert.deepEqual(ack.map((event) => event.value), [0, 1, 0]);
      assert.ok(ack[1].time < report.hostEndCycles);
      assert.ok(ack[2].time > report.hostEndCycles && ack[2].time < 32_000);
      const lastD7 = report.trace.findLast((event) => event.signal === "uno.pin.D7");
      assert.equal(lastD7.value, unoResult);
      assert.equal(lastD7.time, ack[2].time);
    });
  }

  await t.test("an unchecked late HIGH cannot satisfy an expected failure in verification", async () => {
    const project = await loadProject(pythonFixture);
    const fixtureWorkspace = path.join(scratch, "late-fixture");
    const file = "late.fluxbench.json";
    const suitePath = "late.fluxbench-suite.json";
    const outDir = path.join(fixtureWorkspace, "evidence");
    await mkdir(fixtureWorkspace);
    await copyFile(path.join(workspace, project.backends.sil.host.source), path.join(fixtureWorkspace, "handshake.py"));
    project.backends.sil.host.source = "handshake.py";
    project.backends.sil.inputs = ["handshake.py"];
    project.backends.sil.handshake.deadlineUs = 500_000;
    project.scenario.durationMs = 250;
    const [reference] = project.scenario.checks;
    project.scenario.checks.push({ ...reference, id: "ack-too-late", atMs: 250 });
    await writeFile(path.join(fixtureWorkspace, file), JSON.stringify(project));
    await writeFile(path.join(fixtureWorkspace, suitePath), JSON.stringify({
      format: "fluxbench-verification", version: 1, name: "Late ACK",
      cases: [{
        id: "late", name: "Late ACK", project: file, backend: "sil",
        expect: { status: "failed", checkId: "ack-too-late", signal: reference.signal },
      }],
    }));
    const result = await executeVerification({ workspace: fixtureWorkspace, relativePath: suitePath, outDir });
    assert.equal(result.status, "failed");
    assert.deepEqual(result.counts, { passed: 0, failed: 1, error: 0 });
    const [entry] = result.cases;
    assert.match(entry.reason, /Expected the first failure at ack-too-late/);
    const report = JSON.parse(await readFile(path.join(outDir, entry.reportPath), "utf8"));
    assert.equal(report.status, "failed");
    assert.deepEqual(report.checks.map((check) => check.passed), [true, true, false]);
    assert.equal(report.firstMismatch, null);
    const late = report.checks.find((check) => check.id === "ack-too-late");
    assert.equal(late.status, "unchecked");
    assert.equal(late.actual, null);
    assert.match(late.message, /beyond the simulated horizon/);
    assert.ok(report.simulatedThroughCycles >= 32_000 && report.simulatedThroughCycles < 32_010);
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
    assert.equal(report.hostEndCycles, report.simulatedThroughCycles);
    assert.ok(report.diagnostics.some((message) => message.includes("Acknowledgment was not observed")));
    assert.ok(report.trace.every((event) => event.signal !== "uno.pin.D7" || event.value !== 1));
  });
});
