// Plan a sandboxed invocation for Python. The stream protocol stays on direct
// pipes between Python and bubblewrap, including cancellation and timeouts.
import { readFile } from "node:fs/promises";
import path from "node:path";
import { sandboxAvailable, sandboxInvocation } from "../sandbox.mjs";
import { confinedModelArtifact, rejectUnsupportedSource } from "./simulate.mjs";

async function plan(phase, folder, argument) {
  const build = path.join(folder, "build");
  const run = path.join(folder, "run");
  if (phase === "build") {
    rejectUnsupportedSource(await readFile(path.join(build, "top.sv"), "utf8"));
    if (!sandboxAvailable()) {
      throw new Error("Sandbox self-test failed. HDLStream requires Linux namespaces, bubblewrap, prlimit and Python 3.");
    }
    return sandboxInvocation(argument, [
      "--cc", "--exe", "--build", "-j", "2", "--threads", "1",
      "--top-module", "fluxbench_stream", "--prefix", "Vstream",
      "--timescale-override", "1ps/1ps", "--no-timing", "--assert",
      "-Werror-WIDTH", "-Wno-fatal", "--no-relative-includes",
      "--Mdir", "obj_dir", "-o", "fluxbench-sim", "stream.sv", "top.sv", "stream.cpp",
    ], build);
  }
  if (phase === "run") {
    const artifact = await confinedModelArtifact(build);
    return sandboxInvocation("/run/fluxbench-sim", [argument], run, run, {}, artifact);
  }
  throw new Error("Unsupported stream phase");
}

try {
  const invocation = await plan(...process.argv.slice(2));
  process.stdout.write(JSON.stringify([invocation.command, ...invocation.args]));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
