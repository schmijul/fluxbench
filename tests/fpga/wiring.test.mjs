import assert from "node:assert/strict";
import test from "node:test";

import { catalog, connectionError, solve } from "../../dist/data.js";
import { fpgaWiring } from "../../dist/fpga/wiring.js";
import { drawModel, sizes } from "../../dist/models.js";

function part(id, type, props = {}) {
  return { id, type, x: 0, y: 0, props: { ...(catalog[type]?.props || {}), ...props } };
}

function baseParts() {
  return [
    part("fpga", "fpga"),
    part("source", "iqSource"),
    part("monitor", "iqMonitor"),
    part("button", "button"),
    part("led", "led"),
    part("uno", "arduino"),
    part("usrp", "usrp"),
    part("amp", "amp"),
  ];
}

test("FPGA catalog slots and defaults match the simulation contract", () => {
  assert.deepEqual(catalog.fpga.pins, [
    "IQ_IN", "IQ_OUT",
    "GPIO_IN0", "GPIO_IN1", "GPIO_IN2", "GPIO_IN3", "GPIO_IN4", "GPIO_IN5", "GPIO_IN6", "GPIO_IN7",
    "GPIO_OUT0", "GPIO_OUT1", "GPIO_OUT2", "GPIO_OUT3", "GPIO_OUT4", "GPIO_OUT5", "GPIO_OUT6", "GPIO_OUT7",
    "GND",
  ]);
  assert.deepEqual(catalog.fpga.props, { clockHz: 1000000, resetCycles: 2, tailCycles: 4, gpioMask: 0 });
  assert.deepEqual(catalog.iqSource.pins, ["IQ_OUT"]);
  assert.deepEqual(catalog.iqMonitor.pins, ["IQ_IN"]);
});

test("FPGA and I/Q models are distinct drawable components", () => {
  assert.deepEqual(sizes.fpga, [116, 78]);
  assert.deepEqual(sizes.iqSource, [82, 52]);
  assert.deepEqual(sizes.iqMonitor, [88, 58]);

  for (const type of ["fpga", "iqSource", "iqMonitor"]) {
    const calls = [];
    const graphics = Object.fromEntries(["box", "disc", "line", "label"].map((name) => [name, (...args) => calls.push([name, args])]));
    assert.doesNotThrow(() => drawModel(type, graphics));
    assert.ok(calls.length > 10, `${type} should have a detailed physical model`);
  }
});

test("connection rules accept only the supported FPGA graph", () => {
  const state = { parts: baseParts(), wires: [] };
  assert.equal(connectionError(state, ["source", "IQ_OUT"], ["fpga", "IQ_IN"]), null);
  assert.equal(connectionError(state, ["fpga", "IQ_OUT"], ["monitor", "IQ_IN"]), null);
  assert.equal(connectionError(state, ["button", "OUT"], ["fpga", "GPIO_IN0"]), null);
  assert.equal(connectionError(state, ["fpga", "GPIO_OUT0"], ["led", "A"]), null);
  assert.equal(connectionError(state, ["button", "GND"], ["fpga", "GND"]), null);

  assert.match(connectionError(state, ["source", "IQ_OUT"], ["usrp", "RX"]), /different signal types/i);
  assert.match(connectionError(state, ["source", "IQ_OUT"], ["monitor", "IQ_IN"]), /only I\/Q Source.*FPGA/i);
  assert.match(connectionError(state, ["uno", "D2"], ["fpga", "GPIO_IN0"]), /only push buttons/i);
  assert.match(connectionError(state, ["fpga", "GPIO_OUT0"], ["amp", "EN"]), /only push buttons.*LEDs/i);
  assert.match(connectionError(state, ["fpga", "IQ_OUT"], ["fpga", "IQ_IN"]), /same component/i);
});

test("FPGA-related inputs reject multiple drivers without changing legacy GPIO rules", () => {
  const parts = [...baseParts(), part("button2", "button"), part("fpga2", "fpga"), part("uno2", "arduino")];
  const state = {
    parts,
    wires: [
      { from: ["button", "OUT"], to: ["fpga", "GPIO_IN0"] },
      { from: ["fpga", "GPIO_OUT0"], to: ["led", "A"] },
      { from: ["uno", "D2"], to: ["amp", "EN"] },
    ],
  };
  assert.match(connectionError(state, ["button2", "OUT"], ["fpga", "GPIO_IN0"]), /already has a source/i);
  assert.match(connectionError(state, ["uno2", "D3"], ["led", "A"]), /already has a source/i);
  assert.equal(connectionError(state, ["uno2", "D3"], ["amp", "EN"]), null);
});

test("fpgaWiring derives stream endpoints and combines grounded button state with board mask", () => {
  const parts = [
    part("fpga", "fpga", { gpioMask: 1 }),
    part("source", "iqSource"),
    part("monitor-a", "iqMonitor"),
    part("monitor-b", "iqMonitor"),
    part("button", "button", { pressed: 0 }),
    part("led", "led"),
  ];
  const state = {
    parts,
    inputs: { button: { OUT: true } },
    wires: [
      { from: ["source", "IQ_OUT"], to: ["fpga", "IQ_IN"] },
      { from: ["fpga", "IQ_OUT"], to: ["monitor-a", "IQ_IN"] },
      { from: ["fpga", "IQ_OUT"], to: ["monitor-b", "IQ_IN"] },
      { from: ["button", "OUT"], to: ["fpga", "GPIO_IN2"] },
      { from: ["button", "GND"], to: ["fpga", "GND"] },
      { from: ["fpga", "GPIO_OUT3"], to: ["led", "A"] },
      { from: ["fpga", "GND"], to: ["led", "K"] },
    ],
  };

  assert.deepEqual(fpgaWiring(state, "fpga"), {
    sourceId: "source",
    monitorIds: ["monitor-a", "monitor-b"],
    gpioMask: 5,
  });
});

test("fpgaWiring supports GPIO-only runs", () => {
  const state = { parts: [part("fpga", "fpga", { gpioMask: 0x80 })], wires: [] };
  assert.deepEqual(fpgaWiring(state, "fpga"), { sourceId: null, monitorIds: [], gpioMask: 0x80 });
});

test("a grounded released button clears its lane in the board GPIO preset", () => {
  const state = {
    parts: [part("fpga", "fpga", { gpioMask: 0x84 }), part("button", "button", { pressed: 0 })],
    wires: [
      { from: ["button", "OUT"], to: ["fpga", "GPIO_IN2"] },
      { from: ["button", "GND"], to: ["fpga", "GND"] },
    ],
  };
  assert.equal(fpgaWiring(state, "fpga").gpioMask, 0x80);
});

test("fpgaWiring reports malformed relevant wiring explicitly", () => {
  const missingGround = {
    parts: [part("fpga", "fpga"), part("button", "button", { pressed: 1 })],
    wires: [{ from: ["button", "OUT"], to: ["fpga", "GPIO_IN1"] }],
  };
  assert.throws(() => fpgaWiring(missingGround, "fpga"), /missing the shared ground/i);

  const unsupported = {
    parts: [part("fpga", "fpga"), part("uno", "arduino")],
    wires: [{ from: ["uno", "D2"], to: ["fpga", "GPIO_IN1"] }],
  };
  assert.throws(() => fpgaWiring(unsupported, "fpga"), /unsupported connection/i);

  const multipleSources = {
    parts: [part("fpga", "fpga"), part("a", "iqSource"), part("b", "iqSource")],
    wires: [
      { from: ["a", "IQ_OUT"], to: ["fpga", "IQ_IN"] },
      { from: ["b", "IQ_OUT"], to: ["fpga", "IQ_IN"] },
    ],
  };
  assert.throws(() => fpgaWiring(multipleSources, "fpga"), /IQ_IN has multiple drivers/i);

  for (const gpioMask of [-1, 256, 1.5, "not-a-mask"]) {
    const malformedMask = { parts: [part("fpga", "fpga", { gpioMask })], wires: [] };
    assert.throws(() => fpgaWiring(malformedMask, "fpga"), /gpioMask must be an integer from 0 to 255/i);
  }
});

test("solve lights a grounded LED from FPGA GPIO_OUTn keys", () => {
  const state = {
    parts: [part("fpga", "fpga"), part("led", "led")],
    wires: [
      { from: ["fpga", "GPIO_OUT6"], to: ["led", "A"] },
      { from: ["fpga", "GND"], to: ["led", "K"] },
    ],
  };
  assert.equal(solve(state, { fpga: { GPIO_OUT6: 1 } }).active.led, true);
  assert.equal(solve(state, { fpga: { GPIO_OUT6: 0 } }).active.led, false);

  state.wires.pop();
  assert.equal(solve(state, { fpga: { GPIO_OUT6: 1 } }).active.led, false);
});
