#!/usr/bin/env bash
# Full local Linux acceptance run. See docs/masterplan-status.md for dependencies.
set -euo pipefail
cd "$(dirname "$0")/.."
export CI=true FLUXBENCH_TEST_NATIVE=1 FLUXBENCH_RUN_SIL_INTEGRATION=1
export FLUXBENCH_NGSPICE="${FLUXBENCH_NGSPICE:-$(command -v ngspice)}"
export FLUXBENCH_OPENEMS="${FLUXBENCH_OPENEMS:-$(command -v openEMS)}"
for cmd in bwrap verilator arduino-cli cmake g++ make iverilog vvp "$FLUXBENCH_NGSPICE" "$FLUXBENCH_OPENEMS"; do
  command -v "$cmd" >/dev/null || { echo "Missing required tool: $cmd" >&2; exit 1; }
done
python3 -c 'import numpy, onnx, onnxruntime, cocotb, playwright'
work=$(mktemp -d)
echo "Evidence directory: $work"
node --test 2>&1 | tee "$work/node.log"
python3 -m unittest discover -s tests/python 2>&1 | tee "$work/python.log"
if grep -E 'skipped(=| )[1-9]' "$work/node.log" "$work/python.log"; then
  echo "Incomplete foundation run" >&2
  exit 1
fi
PYTHONPATH=python python3 tests/pilot/acceptance.py -v
node cli/fluxbench.mjs verify examples/verification/preflight.fluxbench-suite.json --out "$work/preflight"
browser=()
if [[ $# -gt 0 ]]; then browser=(--executable "$1"); fi
for check in smoke fpga_wire_probe workspace_recovery combined_ce circuit_ac_source studio_coherent studio_ber_theory uno_firmware; do
  python3 "tests/browser/$check.py" --browser chromium "${browser[@]}"
done
python3 scripts/bundle.py "$work/bundle"
python3 tests/release_install.py "$work/bundle"
for engine in chromium firefox; do
  python3 tests/browser/studio_offline.py "$work/bundle/Fluxbench.html" --browser "$engine"
done
