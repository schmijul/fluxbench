import test from "node:test";
import assert from "node:assert/strict";

import { catalog, connectionError, demo, readInput, solve } from "../../dist/data.js";
import { drawModel, sizes } from "../../dist/models.js";

function physicalProfile() {
  return {
    parts: [
      { id: "usrp", type: "usrp", x: 0, y: 0, props: { ...catalog.usrp.props } },
      { id: "shift", type: "levelShifter", x: 150, y: 0, props: { ...catalog.levelShifter.props } },
      { id: "uno", type: "arduino", x: 300, y: 0, props: { ...catalog.arduino.props } },
    ],
    wires: [
      { id: "request-low", from: ["usrp", "FP0.0"], to: ["shift", "LV1"], color: "#22d3ee" },
      { id: "request-high", from: ["shift", "HV1"], to: ["uno", "D2"], color: "#22d3ee" },
      { id: "ack-high", from: ["uno", "D7"], to: ["shift", "HV2"], color: "#f5c451" },
      { id: "ack-low", from: ["shift", "LV2"], to: ["usrp", "FP0.1"], color: "#f5c451" },
      { id: "ground-low", from: ["usrp", "GND"], to: ["shift", "GND"], color: "#64748b" },
      { id: "ground-high", from: ["shift", "GND"], to: ["uno", "GND"], color: "#64748b" },
    ],
  };
}

test("B200mini preserves RF pin order and appends the canonical FP0 bank", () => {
  assert.deepEqual(catalog.usrp.pins, [
    "TX", "RX", "GND",
    "FP0.0", "FP0.1", "FP0.2", "FP0.3", "FP0.4", "FP0.5", "FP0.6", "FP0.7",
  ]);
  assert.deepEqual(catalog.levelShifter.pins, ["LV1", "HV1", "LV2", "HV2", "GND"]);
  assert.deepEqual(catalog.levelShifter.props, { lowVoltage: 3.3, highVoltage: 5 });
});

test("canonical request, acknowledgment, and shared-ground nets validate", () => {
  const profile = physicalProfile();
  const state = { parts: profile.parts, wires: [] };
  for (const wire of profile.wires) {
    assert.equal(connectionError(state, wire.from, wire.to), null, wire.id);
    state.wires.push(wire);
  }
});

test("wrong level-shifter sides and reversed channel directions are rejected", () => {
  const { parts } = physicalProfile();
  const state = { parts, wires: [] };

  assert.match(connectionError(state, ["usrp", "FP0.0"], ["shift", "HV2"]), /voltage mismatch/);
  assert.match(connectionError(state, ["uno", "D7"], ["shift", "LV1"]), /voltage mismatch/);
  assert.match(connectionError(state, ["shift", "HV1"], ["usrp", "FP0.1"]), /voltage mismatch/);
  assert.match(connectionError(state, ["shift", "LV2"], ["uno", "D2"]), /voltage mismatch/);
  assert.match(connectionError(state, ["shift", "LV1"], ["usrp", "FP0.0"]), /source pin is not an output/);
  assert.match(connectionError(state, ["usrp", "FP0.0"], ["shift", "HV1"]), /destination pin is not an input/);
  assert.match(connectionError(state, ["uno", "D7"], ["usrp", "FP0.1"]), /voltage mismatch/);
});

test("preview does not invent a mock USRP GPIO source through the shifter", () => {
  const profile = physicalProfile();
  const state = { parts: profile.parts, wires: profile.wires };
  const result = solve(state, { usrp: { "FP0.0": 1 }, uno: { 7: 1 } });
  assert.equal(readInput(state, "uno", "D2"), 0);
  assert.equal(result.levels.shift, null);
  assert.equal(result.active.shift, false);
});

test("level shifter has a drawable model and thumbnail-sized geometry", () => {
  const calls = [];
  const graphics = new Proxy({}, {
    get(_target, method) {
      return (...args) => calls.push([method, ...args]);
    },
  });
  drawModel("levelShifter", graphics);
  assert.deepEqual(sizes.levelShifter, [58, 42]);
  assert.ok(calls.some(([method]) => method === "box"));
  assert.ok(calls.some(([method, _x, _y, _z, text]) => method === "label" && text === "LV/HV SHIFTER"));
  assert.ok(calls.length > 30);
});

test("RF and GPIO remain separate domains and existing RF gain is preserved", () => {
  const profile = physicalProfile();
  const state = { parts: profile.parts, wires: [] };
  assert.match(connectionError(state, ["usrp", "FP0.0"], ["usrp", "RX"]), /same component/);
  assert.match(connectionError(state, ["usrp", "TX"], ["shift", "LV1"]), /different signal types/);
  assert.match(connectionError(state, ["usrp", "FP0.8"], ["shift", "LV1"]), /does not exist/);
  const oldDemo = demo();
  assert.equal(solve(oldDemo, { uno: { 7: 1 } }).levels.splitter, 15.89);
});

test("voltage checks apply to the SIL profile while legacy preview wiring is preserved", () => {
  const state = physicalProfile();
  state.parts.push({ id: "esp", type: "esp32", props: { ...catalog.esp32.props } });
  assert.equal(connectionError(state, ["esp", "GPIO5"], ["usrp", "FP0.3"]), null);
  assert.equal(connectionError(state, ["uno", "D6"], ["esp", "GPIO4"]), null);
});
