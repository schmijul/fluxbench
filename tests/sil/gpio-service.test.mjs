import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

import { ManualGpioService } from "../../native/sil/gpio-service.mjs";
import { validateProjectGraph } from "../../native/sil/profile.mjs";

class FakeEmulator {
  cycles = 0;
  outputs = new Map();
  inputs = new Map();

  isOutput(pin) { return this.outputs.has(pin); }
  pinValue(pin) { return this.outputs.get(pin) ?? 0; }
  setInput(pin, value) { this.inputs.set(pin, Number(Boolean(value))); }
  advanceUs(duration) { this.cycles += duration * 16; }
}

test("manual GPIO masks preserve unrelated bits and use contract signal IDs", () => {
  const emulator = new FakeEmulator();
  const trace = [];
  const service = new ManualGpioService(emulator, trace, []);

  assert.equal(service.setDirection("FP0", 0b00000101, 0b00000101), 0b00000101);
  assert.equal(service.setDirection("FP0", 0b00000100, 0), 0b00000001);
  assert.equal(service.write("FP0", 0b00000001, 0b00000001), 0b00000001);
  assert.equal(emulator.inputs.get("D2"), 1);
  assert.equal(service.read("FP0", 0b00000101), 0b00000001);
  assert.ok(trace.some((event) => event.signal === "usrp.pin.FP0.0" && event.value === 1));
  assert.ok(trace.every((event) => !event.signal.endsWith(".direction")));
});

test("manual GPIO rejects unsupported banks, masks, directions, and operations", () => {
  const service = new ManualGpioService(new FakeEmulator(), [], []);
  assert.throws(() => service.read("FP1", 1), (error) => error.code === "UNSUPPORTED_BANK");
  assert.throws(() => service.read("FP0", 0x100), (error) => error.code === "INVALID_MASK");
  assert.throws(() => service.write("FP0", 1, 1), (error) => error.code === "DIRECTION_MISMATCH");
  assert.throws(() => service.handle({ id: 1, op: "toggle" }), (error) => error.code === "UNSUPPORTED_OPERATION");
});

test("canonical wiring requires shared ground and a 3.3 V/5 V shifter", async () => {
  const project = JSON.parse(await readFile(new URL("../../examples/gpio/uno-b200mini-good.fluxbench.json", import.meta.url), "utf8"));
  const config = project.backends.sil;
  assert.deepEqual(validateProjectGraph(project, config), { uno: "uno", usrp: "usrp", shift: "shift" });

  const wrongVoltage = structuredClone(project);
  wrongVoltage.parts.find((part) => part.id === "shift").props.highVoltage = 3.3;
  assert.throws(() => validateProjectGraph(wrongVoltage, config), /translate 3\.3 V on LV to 5 V on HV/);

  const noCommonGround = structuredClone(project);
  noCommonGround.wires = noCommonGround.wires.filter((wire) => wire.id !== "ground-shift-usrp");
  assert.throws(() => validateProjectGraph(noCommonGround, config), /connect Uno, B200mini and level-shifter ground/);

  const extraDriver = structuredClone(project);
  extraDriver.wires.push({ from: ["uno", "D6"], to: ["shift", "HV2"] });
  assert.throws(() => validateProjectGraph(extraDriver, config), /Disconnect extra wires.*Uno D7/);
});
