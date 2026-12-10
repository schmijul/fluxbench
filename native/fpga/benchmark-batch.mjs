import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import { fpgaStatus, simulateFpga, simulateFpgaBatch } from "./simulate.mjs";

// Count true compile invocations, not version queries. The wrapper only
// forwards to the caller's installed compiler, preserving both real paths.
const wrapper = `#!/bin/sh
if [ "$1" = "--binary" ]; then
  printf '%s\\n' build >> "$FLUXBENCH_BENCH_BUILD_LOG"
fi
exec "$FLUXBENCH_BENCH_REAL_VERILATOR" "$@"
`;

const folder = await mkdtemp(join(tmpdir(), "fluxbench-native-batch-bench-"));
try {
  const verilatorPath = join(folder, "record-verilator");
  const countFile = join(folder, "builds");
  process.env.FLUXBENCH_BENCH_BUILD_LOG = countFile;
  process.env.FLUXBENCH_BENCH_REAL_VERILATOR = process.env.FLUXBENCH_VERILATOR ?? "verilator";
  await writeFile(countFile, "", { mode: 0o600 });
  await writeFile(verilatorPath, wrapper, { mode: 0o700 });
  const compileCount = async () => (await readFile(countFile, "utf8")).split("\n").filter(Boolean).length;
  const status = await fpgaStatus({ verilatorPath });
  assert.equal(status.available, true, status.diagnostics.join("\n"));
  const source = await readFile(new URL("../../dist/examples/fir.sv", import.meta.url), "utf8");
  const build = { source, clockHz: 1_000_000 };
  const stimuli = Array.from({ length: 20 }, (_, n) => ({
    resetCycles: 1 + n % 3, tailCycles: n % 5, gpioMask: n * 9,
    samples: Array.from({ length: n + 4 }, (_, k) => [1024 + n * 79 - k * 99, -521 + n * 199 + k * 83]),
  }));
  const time = performance.now();
  const batch = await simulateFpgaBatch(build, stimuli, { verilatorPath });
  const batchMs = performance.now() - time;
  assert.equal(batch.status, "ok", batch.diagnostics?.join("\n"));
  assert.equal(await compileCount(), 1);
  assert.equal(batch.results.length, stimuli.length);
  for (const result of batch.results) assert.equal(result.status, "ok", result.diagnostics.join("\n"));
  assert.equal(new Set(batch.results.map(result => JSON.stringify(result.cycles))).size, 20);
  console.log(`Batch: ${batchMs.toFixed(1)} ms, one real build, ${stimuli.length} different successful traces.`);
  const baseline = performance.now();
  for (const [index, stimulus] of stimuli.entries()) {
    const fresh = await simulateFpga({ ...build, ...stimulus }, { verilatorPath });
    assert.equal(fresh.status, "ok", fresh.diagnostics.join("\n"));
    assert.deepEqual(batch.results[index], fresh);
    console.log(`Fresh build and full result matched for case ${index + 1}.`);
  }
  const freshMs = performance.now() - baseline;
  assert.equal(await compileCount(), 21);
  console.log(JSON.stringify({ verilator: status.toolVersion, cases: stimuli.length,
    batchBuilds: 1, freshBuilds: 20, freshMs, batchMs, speedup: freshMs / batchMs }));
} finally {
  await rm(folder, { recursive: true, force: true });
}
