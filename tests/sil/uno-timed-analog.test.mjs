import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { UnoEmulator, loadAvr8js } from "../../native/sil/avr-emulator.mjs";
import { compileUno } from "../../native/sil/toolchain.mjs";
import { parseIntelHex } from "../../native/sil/intel-hex.mjs";

test("compiled Uno firmware exercises Timer0 pin D5 and timed ADC conversion", async t => {
  const cwd = new URL("../../", import.meta.url).pathname;
  const manifest = JSON.parse(await readFile(join(cwd, "native/sil/tools-manifest.json"), "utf8"));
  const outDir = await mkdtemp(join(tmpdir(), "flux-uno-adc-"));
  t.after(() => rm(outDir, { recursive: true, force: true }));
  let sketch;
  try {
    loadAvr8js();
    sketch = await compileUno({ cwd, manifest, sketchPath: join(cwd, "examples/firmware/pwm-rc-adc"), outDir });
  } catch (error) {
    if (!process.env.CI && !process.env.FLUXBENCH_RUN_SIL_INTEGRATION && ["MISSING_AVR8JS", "MISSING_ARDUINO_CLI"].includes(error.code)) return t.skip(error.message);
    throw error;
  }
  const image = parseIntelHex(sketch.hex);
  const simulate = grounded => {
    const trace = [];
    let lastCycle = 0, volts = 0, drive = 0;
    const advance = cycles => {
      volts = drive + (volts - drive) * Math.exp(-(cycles - lastCycle) / 16000);
      lastCycle = cycles;
      return volts;
    };
    const board = new UnoEmulator(image, undefined, {
      readVoltage(pin, _timeUs, cycles) {
        assert.equal(pin, "A0");
        return advance(cycles);
      },
      onTrace(sample) {
        trace.push(sample);
        if (sample.source === "D5" && sample.quantity === "logic") {
          advance(sample.cycles);
          drive = grounded ? 0 : sample.value * 5;
        }
      },
    });
    board.advanceUs(10000);
    return trace;
  };
  const connected = simulate(false), grounded = simulate(true);
  const d5Events = trace => trace.filter(s => s.source === "D5" && s.quantity === "logic");
  assert.deepEqual(d5Events(connected), d5Events(grounded));
  for (const trace of [connected, grounded]) {
    const d5 = d5Events(trace);
    const high = d5.filter(s => s.value === 1);
    assert.ok(high.length >= 8);
    assert.ok(high.slice(2).every((s, i) => Math.abs(s.cycles - high[i+1].cycles - 16384) <= 4));
    assert.ok(trace.every((s, i) => i === 0 || s.cycles >= trace[i-1].cycles));
  }
  for (const trace of [connected, grounded]) {
    const samples = new Map(trace.filter(s => s.quantity === "voltage").map(s => [s.cycles, s.value]));
    const counts = trace.filter(s => s.quantity === "adc");
    assert.ok(counts.length >= 20);
    assert.ok(counts.every(s => s.sampleCycles < s.cycles &&
      s.value === Math.floor(samples.get(s.sampleCycles) * 1024 / 5)));
  }
  assert.ok(connected.some(s => s.quantity === "adc" && s.value > 500));
  assert.ok(grounded.filter(s => s.quantity === "adc").every(s => s.value === 0));
});
