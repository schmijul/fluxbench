import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";

import { wiringCsv, wiringSvg } from "../../dist/export/wiring.js";
import { createFirExample } from "../../dist/fpga/example.js";
import { demo } from "../../dist/data.js";

function csvRows(value) {
  const rows = [];
  let row = [];
  let cell = "";
  let quoted = false;
  for (let index = 0; index < value.length; index += 1) {
    const character = value[index];
    if (quoted && character === '"' && value[index + 1] === '"') {
      cell += '"';
      index += 1;
    } else if (character === '"') {
      quoted = !quoted;
    } else if (!quoted && character === ",") {
      row.push(cell);
      cell = "";
    } else if (!quoted && character === "\r" && value[index + 1] === "\n") {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
      index += 1;
    } else {
      cell += character;
    }
  }
  const [headers, ...body] = rows;
  return body.map((values) => Object.fromEntries(headers.map((header, index) => [header, values[index]])));
}

function gpioProject() {
  return {
    name: "Uno / B200mini characterized handoff",
    parts: [
      { id: "uno", type: "arduino" },
      { id: "b200", type: "usrp" },
      { id: "shift", type: "levelShifter", props: { lowVoltage: 3.3, highVoltage: 5 } },
    ],
    wires: [
      { id: "request-low", from: ["b200", "GPIO0"], to: ["shift", "LV1"] },
      { id: "request-high", from: ["shift", "HV1"], to: ["uno", "D7"] },
      { id: "b200-ground", from: ["b200", "GND"], to: ["shift", "GND"] },
      { id: "uno-ground", from: ["uno", "GND"], to: ["shift", "GND"] },
      { id: "unsafe-direct", from: ["uno", "D8"], to: ["b200", "GPIO1"] },
    ],
  };
}

test("B200mini J6 GPIO, supply and ground pins match the official connector table", () => {
  const pins = [
    ["3V3", "1"], ["GPIO0", "2"], ["GPIO1", "3"], ["GPIO2", "4"], ["GPIO3", "5"],
    ["GND", "6"], ["GPIO4", "8"], ["GPIO5", "9"], ["GPIO6", "10"], ["GPIO7", "11"],
  ];
  const project = {
    parts: [
      { id: "b200", type: "usrp" },
      ...pins.map(([pin]) => ({ id: `sink-${pin}`, type: "esp32" })),
    ],
    wires: pins.map(([pin]) => ({ id: `j6-${pin}`, from: ["b200", pin], to: [`sink-${pin}`, "GPIO20"] })),
  };
  const rows = csvRows(wiringCsv(project));
  for (const [logical, physical] of pins) {
    const row = rows.find((candidate) => candidate.wire_id === `j6-${logical}`);
    assert.ok(row, `missing ${logical}`);
    assert.equal(row.from_connector, "J6", logical);
    assert.equal(row.from_physical_pin, physical, logical);
    assert.equal(row.from_characterized, "yes", logical);
  }
  assert.match(rows.find((row) => row.wire_id === "j6-3V3").notes, /pin 7 is the second 3\.3 V pin/);
  assert.match(rows.find((row) => row.wire_id === "j6-GND").notes, /pin 12 is the second ground pin/);
});

test("the characterized GPIO handoff includes level-shifter sides and all three grounds", () => {
  const project = gpioProject();
  const rows = csvRows(wiringCsv(project));
  const requestLow = rows.find((row) => row.wire_id === "request-low");
  const requestHigh = rows.find((row) => row.wire_id === "request-high");
  const b200Ground = rows.find((row) => row.wire_id === "b200-ground");
  const unoGround = rows.find((row) => row.wire_id === "uno-ground");
  const direct = rows.find((row) => row.wire_id === "unsafe-direct");

  assert.equal(requestLow.from_connector, "J6");
  assert.equal(requestLow.from_physical_pin, "2");
  assert.match(requestLow.level_shifting, /channel 1.*3\.3 V low side/);
  assert.equal(requestHigh.from_connector, "level-shifter header marking “HV1”");
  assert.equal(requestHigh.to_connector, "DIGITAL 0–7");
  assert.equal(requestHigh.to_physical_pin, "8");
  assert.match(requestHigh.level_shifting, /channel 1.*5 V high side/);

  assert.equal(b200Ground.net, "GND");
  assert.equal(b200Ground.from_connector, "J6");
  assert.equal(b200Ground.from_physical_pin, "6");
  assert.equal(unoGround.net, "GND");
  assert.equal(unoGround.from_connector, "POWER");
  assert.equal(unoGround.from_physical_pin, "6");
  assert.ok([b200Ground, unoGround].every((row) => row.to_logical_pin === "GND"));
  assert.match(direct.level_shifting, /REQUIRED — 5 V → 3\.3 V level shifter; share ground/);

  const svg = wiringSvg(project);
  for (const part of project.parts) assert.match(svg, new RegExp(`data-component="${part.id}"`));
  for (const wire of project.wires) assert.match(svg, new RegExp(`data-wire="${wire.id}"`));
  assert.match(svg, /<svg [^>]*xml:lang="en"/);
  assert.match(svg, /@page \{ size: A3 landscape/);
  assert.doesNotMatch(svg, /(?:href|src)=["']https?:\/\//);
});

test("equivalent graph order produces byte-identical exports", () => {
  const project = gpioProject();
  const reordered = { ...project, parts: [...project.parts].reverse(), wires: [...project.wires].reverse() };
  assert.equal(wiringCsv(reordered), wiringCsv(project));
  assert.equal(wiringSvg(reordered), wiringSvg(project));
});

test("project text is escaped for SVG and spreadsheet formula injection", () => {
  const project = {
    name: "<unsafe & project>",
    parts: [{ id: "uno", type: "arduino" }, { id: "b200", type: "usrp" }],
    wires: [{ id: "=IMPORTXML", from: ["uno", "D7"], to: ["b200", "GPIO0"], notes: " \t@SUM(A1:A2)" }],
  };
  const csv = wiringCsv(project);
  assert.match(csv, /'=IMPORTXML/);
  assert.match(csv, /' \t@SUM\(A1:A2\)/);
  const svg = wiringSvg(project);
  assert.match(svg, /&lt;unsafe &amp; project&gt;/);
  assert.doesNotMatch(svg, /<unsafe/);
});

test("the FIR cable schedule preserves all I/Q, GPIO, and ground endpoints", async () => {
  const project = createFirExample(await readFile(new URL("../../dist/examples/fir.sv", import.meta.url), "utf8"));
  const rows = csvRows(wiringCsv(project));
  assert.equal(rows.length, 6);
  const byDomain = (domain) => rows.filter((row) => row.domain === domain);
  assert.equal(byDomain("iq").length, 2);
  assert.equal(byDomain("gpio").length, 2);
  assert.equal(byDomain("ground").length, 2);
  assert.equal(new Set(byDomain("ground").map((row) => row.net)).size, 1);
  for (const [index, wire] of project.wires.entries()) {
    const row = rows.find((candidate) =>
      [candidate.from_component_id, candidate.from_logical_pin].join() === wire.from.join()
      && [candidate.to_component_id, candidate.to_logical_pin].join() === wire.to.join());
    assert.ok(row, `missing FIR wire ${index}`);
    assert.equal(row.from_characterized, "no");
    assert.equal(row.to_characterized, "no");
    assert.equal(row.length_m, "");
  }
  const firstStream = rows.find((row) => row.from_component_id === "fir-iq-source");
  assert.match(firstStream.signal_direction, /IQS1\.IQ_OUT → FPGA1\.IQ_IN/);
  assert.match(firstStream.net, /^IQ-\d{3}$/);
  assert.equal(firstStream.from_connector, "Virtual I/Q stream");
  const svg = wiringSvg(project);
  assert.equal((svg.match(/data-schedule-wire=/g) || []).length, 6);
  assert.equal((svg.match(/data-component=/g) || []).length, 5);
  assert.match(svg, /FPGA FIR Filter · Wiring schematic/);
  assert.match(svg, /class="wire iq"/);
  assert.match(svg, /Logical FPGA port · uncharacterized/);
  const reordered = { ...project, parts: [...project.parts].reverse(), wires: [...project.wires].reverse() };
  assert.equal(wiringCsv(reordered), wiringCsv(project));
  assert.equal(wiringSvg(reordered), svg);
});

test("the RF demo exports the exact configured loss and leaves unspecified lengths empty", () => {
  const project = demo();
  const tx = project.wires.find((wire) => wire.from[1] === "TX");
  tx.lengthM = 5;
  tx.lossPerM = 0.3;
  const output = project.wires.find((wire) => wire.from[1] === "OUT");
  delete output.lengthM;
  delete output.lossPerM;
  const rows = csvRows(wiringCsv(project));
  assert.equal(rows.length, project.wires.length);
  const source = rows.find((row) => row.from_logical_pin === "TX");
  assert.equal(source.from_connector, "J1 (TRX SMA)");
  assert.equal(source.total_loss_db, "1.5");
  assert.equal(source.domain, "rf");
  assert.equal(rows.find((row) => row.from_logical_pin === "OUT").length_m, "");
  assert.equal(rows.find((row) => row.from_logical_pin === "OUT").total_loss_db, "");
});

test("the free-space link exports two RF cables without implying physical link connectors", async () => {
  const project = JSON.parse(await readFile(new URL("../../dist/examples/free-space-link.fluxbench.json", import.meta.url), "utf8"));
  const [send, receive] = csvRows(wiringCsv(project));
  assert.equal(send.domain, "rf");
  assert.equal(receive.domain, "rf");
  assert.equal(send.to_characterized, "no");
  assert.equal(receive.from_characterized, "no");
  assert.match(send.notes, /Virtual free-space link port/);
  assert.match(receive.notes, /Virtual free-space link port/);
});
