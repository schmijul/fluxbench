import assert from "node:assert/strict";
import { chmod, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { SshLabTransport } from "../../native/lab/ssh-transport.mjs";

async function fakeSsh(t, source) {
  const directory = await mkdtemp(path.join(tmpdir(), "fluxbench-fake-ssh-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const executable = path.join(directory, "ssh-fixture.mjs");
  await writeFile(executable, `#!/usr/bin/env node\n${source}\n`);
  await chmod(executable, 0o700);
  return executable;
}

test("SSH transport accepts only matching protocol events and the final result", async (t) => {
  const executable = await fakeSsh(t, `
console.log("an untrusted banner");
console.log(JSON.stringify({protocol:1,type:"event",jobId:"other",sequence:1,stage:"ignored"}));
console.log(JSON.stringify({protocol:1,type:"event",jobId:"job-ssh",sequence:1,stage:"reserved"}));
console.log(JSON.stringify({protocol:1,type:"result",jobId:"job-ssh",status:"completed",reservation:{acquired:true,released:true},cleanup:{restored:true},diagnostics:[]}));
`);
  const transport = new SshLabTransport({
    sshAlias: "fixture-host",
    sshPath: executable,
    workerCommand: "/usr/local/bin/fluxbench-lab-worker",
  });
  const events = [];
  const result = await transport.runJob({ protocol: 1, type: "run", jobId: "job-ssh" }, {
    onEvent(event) { events.push(event); },
  });
  assert.equal(result.status, "completed", JSON.stringify(result));
  assert.deepEqual(events.map((event) => event.stage), ["reserved"]);
  assert.deepEqual(result.events.map((event) => event.stage), ["reserved"]);
  assert.equal(result.reservation.released, true);
});

test("SSH transport terminates an interrupted worker and never claims completion", async (t) => {
  const executable = await fakeSsh(t, `
process.stdin.resume();
setInterval(() => {}, 1000);
`);
  const transport = new SshLabTransport({
    sshAlias: "fixture-host",
    sshPath: executable,
    workerCommand: "/usr/local/bin/fluxbench-lab-worker",
  });
  const controller = new AbortController();
  const pending = transport.runJob({ protocol: 1, type: "run", jobId: "job-interrupt" }, { signal: controller.signal });
  setTimeout(() => controller.abort(new Error("test cancellation")), 25);
  const result = await pending;
  assert.equal(result.status, "error");
  assert.equal(result.interrupted, true);
  assert.match(result.diagnostics.join("\n"), /interrupted/);
});
