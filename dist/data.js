/**
 * Component data and the deliberately small signal model used by the lab.
 * All exported functions are pure; persistence belongs to the application.
 */

import { sensorTypes, sensorReading } from "./bench/sensors.js";
import { airPathDefaults, calculateAirPath } from "./bench/rf-airpath.js";

const dcTypes = new Set(["resistor", "capacitor", "dcSource"]);

export const catalog = {
  resistor: {name:"Resistor", category:"Components", pins:["P1","P2"], props:{value:10000}, description:"Ideal resistor. Value in ohms."},
  capacitor: {name:"Capacitor", category:"Components", pins:["P1","P2"], props:{value:0.000001}, description:"Ideal capacitor. Value in farads; open at DC."},
  dcSource: {name:"DC Voltage Source", category:"Components", pins:["P1","P2"], props:{value:5}, description:"Ideal source. Value in volts; P1 is positive."},
  arduino: {
    name: "Arduino Uno",
    category: "Controllers",
    pins: ["5V", "3V3", "GND", "D2", "D3", "D4", "D5", "D6", "D7", "D8", "D9", "D10", "D11", "D12", "D13", "A0", "A1", "A2", "A3", "A4", "A5"],
    props: { voltage: 5, clockMHz: 16 },
    description: "Arduino Uno with digital and analog GPIO pins for basic control tasks.",
  },
  esp32: {
    name: "ESP32",
    category: "Controllers",
    pins: ["VIN", "3V3", "GND", "GPIO2", "GPIO4", "GPIO5", "GPIO12", "GPIO13", "GPIO14", "GPIO15", "GPIO16", "GPIO17", "GPIO18", "GPIO19", "GPIO21", "GPIO22", "GPIO23", "GPIO25", "GPIO26", "GPIO27", "GPIO32", "GPIO33", "GPIO34", "GPIO35"],
    props: { voltage: 3.3, clockMHz: 240 },
    description: "ESP32 controller with 3.3 V GPIO pins for connected circuits.",
  },
  usrp: {
    name: "USRP B200mini",
    category: "RF Modules",
    pins: ["TX", "RX", "GND", "FP0.0", "FP0.1", "FP0.2", "FP0.3", "FP0.4", "FP0.5", "FP0.6", "FP0.7"],
    props: { frequencyHz: 915000000, bandwidthHz: 20000000, txPower: 0, noiseFigureDb: 8, rxFullScaleDbm: -20 },
    description: "Compact USRP B200mini radio with separate RF paths and eight 3.3 V FP0 GPIO pins for firmware SIL.",
  },
  amp: {
    name: "RF Amplifier",
    category: "RF Modules",
    pins: ["IN", "OUT", "EN", "GND"],
    props: { gain: 20, attenuation: 0, enabled: 0 },
    description: "Switchable RF amplifier; EN requires GPIO HIGH and a common ground.",
  },
  rfFilter: {
    name: "RF Bandpass Filter",
    category: "RF Modules",
    pins: ["IN", "OUT"],
    props: { centerMHz: 915, passbandMHz: 20, insertionLoss: 1, rejectionDB: 40 },
    description: "Passes carriers in its band and attenuates carriers outside it. Uses scalar power, not I/Q samples.",
  },
  rfAirPath: {
    name: "Free-space RF Link",
    category: "RF Modules",
    pins: ["IN", "OUT"],
    props: { ...airPathDefaults },
    description: "Two antennas and a direct free-space path. Models scalar carrier power with azimuth-only antenna patterns.",
  },
  splitter: {
    name: "2-Way RF Splitter",
    category: "RF Modules",
    pins: ["IN", "OUT1", "OUT2", "GND"],
    props: { outputs: 2, insertionLoss: 0.5 },
    description: "Passive power splitter with two outputs and low insertion loss.",
  },
  antenna: {
    name: "Antenna",
    category: "RF Modules",
    pins: ["IN", "GND"],
    props: { gain: 2, attenuation: 0 },
    description: "Basic RF antenna with configurable gain.",
  },
  ...sensorTypes,
  buzzer: {
    name: "Active buzzer", category: "Components", pins: ["IN", "GND"], props: {},
    description: "Visual sound indicator. Connect IN to a digital output and GND to the same controller.",
  },
  led: {
    name: "LED",
    category: "Components",
    pins: ["A", "K"],
    props: { forwardVoltage: 2, currentMA: 10 },
    description: "Virtual light-emitting diode with anode A and cathode K.",
  },
  button: {
    name: "Push Button",
    category: "Components",
    pins: ["OUT", "GND"],
    props: { pressed: 0 },
    description: "Interactive push button; OUT is digital HIGH while the button is pressed.",
  },
  levelShifter: {
    name: "Bidirectional Level Shifter",
    category: "Components",
    pins: ["LV1", "HV1", "LV2", "HV2", "GND"],
    props: { lowVoltage: 3.3, highVoltage: 5 },
    description: "Two-channel 3.3 V/5 V level shifter. Channel 1 runs LV to HV and channel 2 runs HV to LV.",
  },
  fpga: {
    name: "FPGA Development Board",
    category: "Controllers",
    pins: [
      "IQ_IN", "IQ_OUT",
      "GPIO_IN0", "GPIO_IN1", "GPIO_IN2", "GPIO_IN3", "GPIO_IN4", "GPIO_IN5", "GPIO_IN6", "GPIO_IN7",
      "GPIO_OUT0", "GPIO_OUT1", "GPIO_OUT2", "GPIO_OUT3", "GPIO_OUT4", "GPIO_OUT5", "GPIO_OUT6", "GPIO_OUT7",
      "GND",
    ],
    props: { clockHz: 1000000, resetCycles: 2, tailCycles: 4, gpioMask: 0 },
    description: "Programmable FPGA board with complex I/Q streams and eight digital inputs and outputs.",
  },
  iqSource: {
    name: "I/Q Source",
    category: "Components",
    pins: ["IQ_OUT"],
    props: {},
    description: "Vector signal source that supplies signed 16-bit I/Q sample pairs.",
  },
  iqMonitor: {
    name: "Signal Monitor",
    category: "Components",
    pins: ["IQ_IN"],
    props: {},
    description: "I/Q stream monitor for inspecting simulated FPGA output samples.",
  },
};

const DEMO = {
  parts: [
    { id: "uno", type: "arduino", x: 230, y: 100, props: { ...catalog.arduino.props } },
    { id: "usrp", type: "usrp", x: 355, y: 370, props: { ...catalog.usrp.props } },
    { id: "amp", type: "amp", x: 585, y: 130, props: { ...catalog.amp.props } },
    { id: "splitter", type: "splitter", x: 740, y: 160, props: { ...catalog.splitter.props } },
  ],
  wires: [
    { from: ["uno", "D7"], to: ["amp", "EN"], color: "#f5c451" },
    { from: ["uno", "GND"], to: ["amp", "GND"], color: "#64748b" },
    { from: ["usrp", "TX"], to: ["amp", "IN"], color: "#22d3ee", lengthM: 1, lossPerM: 0.3 },
    { from: ["amp", "OUT"], to: ["splitter", "IN"], color: "#a78bfa", lengthM: 1, lossPerM: 0.3 },
  ],
  selected: null,
  code: `// Arduino Uno: toggle the RF amplifier once per second
void setup() {
  pinMode(7, OUTPUT);
}

void loop() {
  digitalWrite(7, HIGH);
  delay(1000);
  digitalWrite(7, LOW);
  delay(1000);
}`,
};

/** Return an independent demo state so callers can mutate it safely. */
export function demo() {
  return {
    parts: DEMO.parts.map((part) => ({ ...part, props: { ...part.props } })),
    wires: DEMO.wires.map((wire) => ({ ...wire, from: [...wire.from], to: [...wire.to] })),
    selected: DEMO.selected,
    code: DEMO.code,
  };
}

function parts(state) {
  return Array.isArray(state?.parts) ? state.parts : [];
}

function wires(state) {
  return Array.isArray(state?.wires) ? state.wires : [];
}

function partById(state, id) {
  return parts(state).find((part) => part?.id === id) || null;
}

function propsFor(part) {
  return { ...(catalog[part?.type]?.props || {}), ...(part?.props || {}) };
}

function finite(value, fallback = 0) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function isTwoPortRf(type) {
  return type === "amp" || type === "rfFilter" || type === "rfAirPath";
}

export function pinInfo(type, pin) {
  if (pin === "GND") return { domain: "ground", direction: "passive" };
  if (Object.hasOwn(sensorTypes, type)) {
    if (pin === "VCC") return { domain: "power", direction: "in" };
    return { domain: "gpio", direction: "out" };
  }
  if (type === "buzzer" && pin === "IN") return { domain: "gpio", direction: "in" };
  if (type === "iqSource" && pin === "IQ_OUT") return { domain: "iq", direction: "out" };
  if (type === "iqMonitor" && pin === "IQ_IN") return { domain: "iq", direction: "in" };
  if (type === "fpga") {
    if (pin === "IQ_IN") return { domain: "iq", direction: "in" };
    if (pin === "IQ_OUT") return { domain: "iq", direction: "out" };
    if (/^GPIO_IN[0-7]$/.test(pin)) return { domain: "gpio", direction: "in" };
    if (/^GPIO_OUT[0-7]$/.test(pin)) return { domain: "gpio", direction: "out" };
  }
  if (type === "usrp") {
    if (pin === "TX") return { domain: "rf", direction: "out" };
    if (pin === "RX") return { domain: "rf", direction: "in" };
    if (/^FP0\.[0-7]$/.test(pin)) return { domain: "gpio", direction: "io", voltage: 3.3 };
  }
  if (type === "levelShifter") {
    if (pin === "LV1") return { domain: "gpio", direction: "in", voltage: 3.3 };
    if (pin === "HV1") return { domain: "gpio", direction: "out", voltage: 5 };
    if (pin === "LV2") return { domain: "gpio", direction: "out", voltage: 3.3 };
    if (pin === "HV2") return { domain: "gpio", direction: "in", voltage: 5 };
  }
  if (isTwoPortRf(type)) {
    if (pin === "IN") return { domain: "rf", direction: "in" };
    if (pin === "OUT") return { domain: "rf", direction: "out" };
    if (type === "amp" && pin === "EN") return { domain: "gpio", direction: "in" };
  }
  if (type === "splitter") {
    if (pin === "IN") return { domain: "rf", direction: "in" };
    if (/^OUT\d+$/.test(pin)) return { domain: "rf", direction: "out" };
  }
  if (type === "antenna" && pin === "IN") return { domain: "rf", direction: "in" };
  if (type === "button" && pin === "OUT") return { domain: "gpio", direction: "out" };
  if (type === "led") {
    if (pin === "A") return { domain: "gpio", direction: "in" };
    if (pin === "K") return { domain: "ground", direction: "passive" };
  }
  if (type === "arduino" && /^(D\d+|A\d+)$/.test(pin)) return { domain: "gpio", direction: "io", voltage: 5 };
  if (type === "esp32" && /^GPIO\d+$/.test(pin)) return { domain: "gpio", direction: "io", voltage: 3.3 };
  if (["5V", "3V3", "VIN"].includes(pin)) return { domain: "power", direction: "out" };
  return { domain: "unknown", direction: "passive" };
}

function hasSilGpio(type) {
  return type === "usrp" || type === "levelShifter";
}

/**
 * Validate one proposed, directed connection. RF connections must run from an
 * output to an input; ground connections are intentionally directionless.
 */
function connectionErrorBase(state, from, to) {
  if (!Array.isArray(from) || from.length < 2 || !Array.isArray(to) || to.length < 2) {
    return "A connection requires two complete endpoints.";
  }

  const [fromId, fromPin] = from;
  const [toId, toPin] = to;
  if (fromId === toId && fromPin === toPin) return "A pin cannot be connected to itself.";

  const source = partById(state, fromId);
  const target = partById(state, toId);
  if (!source || !target) return "At least one component in the connection was not found.";
  if (source.id === target.id) return "Pins on the same component cannot be directly connected here.";

  if (!catalog[source.type]?.pins.includes(fromPin)) return `Pin “${fromPin}” does not exist on the source component.`;
  if (!catalog[target.type]?.pins.includes(toPin)) return `Pin “${toPin}” does not exist on the destination component.`;

  if (dcTypes.has(source.type) || dcTypes.has(target.type)) {
    const compatible = (p,pin) => dcTypes.has(p.type) || (p.type === "arduino" && /^(5V|3V3|GND|D5|A[0-5])$/.test(pin));
    return compatible(source,fromPin) && compatible(target,toPin)
      ? null : "Use circuit components or Uno supply, ground, D5 and analog input pins.";
  }

  const sourceInfo = pinInfo(source.type, fromPin);
  const targetInfo = pinInfo(target.type, toPin);
  if (sourceInfo.domain !== targetInfo.domain) {
    return "These pins carry different signal types.";
  }
  if (sourceInfo.domain === "power" && toPin === "VCC" && source.type !== "arduino") {
    return "Power this sensor from the Uno 5V or 3V3 pin.";
  }
  if (sourceInfo.domain === "gpio" && Object.hasOwn(sensorTypes, source.type)) {
    const analog = sensorTypes[source.type].analog;
    if (target.type !== "arduino" || !(analog ? /^A[0-5]$/ : /^D\d+$/).test(toPin)) {
      return analog ? "Connect an analog sensor to Uno A0–A5." : "Connect a digital sensor to Uno D2–D13.";
    }
  }
  if (sourceInfo.domain === "gpio" && Object.hasOwn(sensorTypes, source.type)
      && wires(state).some(w => touches(w.to, source.id, "VCC") && w.from[0] !== target.id)) {
    return "Route the sensor output to the Uno supplying its power.";
  }
  if (toPin === "VCC" && wires(state).some(w => w.from[0] === target.id && w.from[1] !== "GND" && w.to[0] !== source.id)) {
    return "Supply the sensor from the Uno reading its output.";
  }
  if (target.type === "buzzer" && toPin === "IN" &&
      !(source.type === "arduino" && /^D/.test(fromPin) || source.type === "esp32" && /^GPIO/.test(fromPin))) {
    return "Connect the buzzer to a controller digital output.";
  }
  if (sourceInfo.domain === "unknown") return "No compatible connection is defined for these pins.";
  if (sourceInfo.domain === "rf" && (sourceInfo.direction !== "out" || targetInfo.direction !== "in")) {
    return "RF connections must run from an output to an input.";
  }
  if (sourceInfo.domain === "iq" && (sourceInfo.direction !== "out" || targetInfo.direction !== "in")) {
    return "I/Q connections must run from an output to an input.";
  }
  if (sourceInfo.domain === "iq") {
    const sourceToFpga = source.type === "iqSource" && fromPin === "IQ_OUT"
      && target.type === "fpga" && toPin === "IQ_IN";
    const fpgaToMonitor = source.type === "fpga" && fromPin === "IQ_OUT"
      && target.type === "iqMonitor" && toPin === "IQ_IN";
    if (!sourceToFpga && !fpgaToMonitor) {
      return "I/Q streams support only I/Q Source → FPGA and FPGA → Signal Monitor connections.";
    }
  }
  if (["gpio", "power"].includes(sourceInfo.domain) && sourceInfo.direction === "in") {
    return "The source pin is not an output.";
  }
  if (["gpio", "power"].includes(sourceInfo.domain) && targetInfo.direction === "out") {
    return "The destination pin is not an input.";
  }
  if (sourceInfo.domain === "gpio" && (hasSilGpio(source.type) || hasSilGpio(target.type))
      && sourceInfo.voltage != null && targetInfo.voltage != null && sourceInfo.voltage !== targetInfo.voltage) {
    return `GPIO voltage mismatch (${sourceInfo.voltage} V to ${targetInfo.voltage} V). Use the matching side of a level shifter.`;
  }
  if (sourceInfo.domain === "gpio" && (source.type === "fpga" || target.type === "fpga")) {
    const buttonToInput = source.type === "button" && sourceInfo.direction === "out"
      && target.type === "fpga" && /^GPIO_IN[0-7]$/.test(toPin);
    const outputToLed = source.type === "fpga" && /^GPIO_OUT[0-7]$/.test(fromPin)
      && target.type === "led" && toPin === "A";
    if (!buttonToInput && !outputToLed) {
      return "FPGA GPIO supports only push buttons as inputs and LEDs as outputs.";
    }
  }
  return null;
}

function sameConnection(wire, from, to) {
  return (touches(wire?.from, from[0], from[1]) && touches(wire?.to, to[0], to[1])) ||
    (touches(wire?.from, to[0], to[1]) && touches(wire?.to, from[0], from[1]));
}

function endpointKey(endpoint) {
  return JSON.stringify(endpoint);
}

function addEdge(adjacency, from, to) {
  const key = endpointKey(from);
  if (!adjacency.has(key)) adjacency.set(key, []);
  adjacency.get(key).push(to);
}

function validRfWire(state, wire) {
  if (connectionErrorBase(state, wire?.from, wire?.to)) return false;
  const source = partById(state, wire.from[0]);
  return pinInfo(source.type, wire.from[1]).domain === "rf";
}

function wouldCreateRfCycle(state, from, to, existingWires = wires(state)) {
  const adjacency = new Map();

  for (const part of parts(state)) {
    if (isTwoPortRf(part.type)) addEdge(adjacency, [part.id, "IN"], [part.id, "OUT"]);
    if (part.type === "splitter") {
      for (const pin of catalog.splitter.pins.filter((candidate) => /^OUT\d+$/.test(candidate))) {
        addEdge(adjacency, [part.id, "IN"], [part.id, pin]);
      }
    }
    // USRP RX is intentionally terminal: there is no RX -> TX internal edge.
  }
  for (const wire of existingWires) {
    if (validRfWire(state, wire)) addEdge(adjacency, wire.from, wire.to);
  }

  const sought = endpointKey(from);
  const pending = [to];
  const visited = new Set();
  while (pending.length) {
    const endpoint = pending.pop();
    const key = endpointKey(endpoint);
    if (key === sought) return true;
    if (visited.has(key)) continue;
    visited.add(key);
    pending.push(...(adjacency.get(key) || []));
  }
  return false;
}

/**
 * Validate a proposed connection, including wires already present in state.
 * Passing an existing pair a second time reports it as a duplicate.
 */
export function connectionError(state, from, to) {
  const error = connectionErrorBase(state, from, to);
  if (error) return error;
  if (wires(state).some((wire) => sameConnection(wire, from, to))) {
    return "This connection already exists.";
  }
  const source = partById(state, from[0]);
  const target = partById(state, to[0]);
  const sourceInfo = pinInfo(source.type, from[1]);
  const targetInfo = pinInfo(target.type, to[1]);
  if (["power", "gpio"].includes(sourceInfo.domain) && wires(state).some(wire =>
    touches(wire.to, ...to) && (Object.hasOwn(sensorTypes, source.type) || to[1] === "VCC"
      || Object.hasOwn(sensorTypes, partById(state, wire.from[0])?.type)))) {
    return "This sensor connection already has a source.";
  }
  const fpgaRelated = source.type === "fpga" || target.type === "fpga"
    || source.type === "iqSource" || target.type === "iqMonitor"
    || wires(state).some((wire) => touches(wire?.to, to[0], to[1])
      && partById(state, wire?.from?.[0])?.type === "fpga");
  if (fpgaRelated && targetInfo.direction === "in" && ["gpio", "iq"].includes(targetInfo.domain)
      && wires(state).some((wire) => touches(wire?.to, to[0], to[1]))) {
    return "This input already has a source.";
  }
  if (sourceInfo.domain === "rf") {
    if (wires(state).some((wire) => validRfWire(state, wire) && touches(wire.to, to[0], to[1]))) {
      return "This RF input already has a source.";
    }
    if (wouldCreateRfCycle(state, from, to)) {
      return "This RF connection would create a signal cycle.";
    }
  }
  return null;
}

function normalizedControllerPin(part, pin) {
  if (typeof pin === "number" || /^\d+$/.test(String(pin))) {
    if (part?.type === "arduino" && pin >= 14 && pin <= 19) return `A${pin - 14}`;
    return part?.type === "esp32" ? `GPIO${pin}` : `D${pin}`;
  }
  return String(pin);
}

function touches(endpoint, id, pin) {
  return Array.isArray(endpoint) && endpoint[0] === id && endpoint[1] === pin;
}

function joins(wire, aId, aPin, bId, bPin) {
  return (touches(wire?.from, aId, aPin) && touches(wire?.to, bId, bPin)) ||
    (touches(wire?.to, aId, aPin) && touches(wire?.from, bId, bPin));
}

function buttonValue(state, button) {
  const input = state?.inputs?.[button.id];
  if (typeof input === "number" || typeof input === "boolean") return input ? 1 : 0;
  if (input && (typeof input.OUT === "number" || typeof input.OUT === "boolean")) return input.OUT ? 1 : 0;
  return finite(propsFor(button).pressed, 0) > 0 ? 1 : 0;
}

/** A modeled source's active output, not its stored write latch. */
export function readDigitalDrive(state, outputs, id, pin) {
  const part = partById(state, id);
  if (!part || !catalog[part.type]?.pins.includes(pin)) return undefined;
  if (Object.hasOwn(sensorTypes, part.type)) {
    const reading = wiredSensor(state, part);
    return reading.powered ? reading.outputs[pin]?.level : undefined;
  }
  if (part.type === "button" && pin === "OUT") return buttonValue(state, part);
  if (!((part.type === "arduino" && /^(D|A)\d+$/.test(pin))
    || (part.type === "esp32" && /^GPIO\d+$/.test(pin))
    || (part.type === "fpga" && /^GPIO_OUT[0-7]$/.test(pin)))) return undefined;

  const values = outputs?.[id];
  const numeric = /^(?:D|GPIO)(\d+)$/.exec(pin)?.[1];
  const value = [values, values?.[pin], numeric === undefined ? undefined : values?.[numeric]]
    .find(candidate => typeof candidate === "boolean" || Number.isFinite(candidate));
  return value === undefined ? undefined : Number(value) > 0 ? 1 : 0;
}

/**
 * One endpoint and its validated, immediate incoming drivers. No multi-hop
 * propagation, electrical contention model, or conduction through loads.
 */
export function resolveDigitalEndpoint(state, outputs, id, pin, gpioWires) {
  const part = partById(state, id);
  if (!part || !catalog[part.type]?.pins.includes(pin)
      || pinInfo(part.type, pin).domain !== "gpio" || hasSilGpio(part.type)) {
    return { status: "unsupported", drivers: [] };
  }
  const drivers = [];
  const collect = (endpoint) => {
    const level = readDigitalDrive(state, outputs, ...endpoint);
    if (level !== undefined) drivers.push({ endpoint, level });
  };
  collect([id, pin]);
  for (const wire of gpioWires ?? wires(state)) {
    if (touches(wire?.to, id, pin) && (gpioWires || !connectionErrorBase(state, wire?.from, wire.to))) {
      collect(wire.from);
    }
  }
  const high = drivers.some(driver => driver.level === 1);
  const low = drivers.some(driver => driver.level === 0);
  return { status: high ? (low ? "conflict" : "high") : (low ? "low" : "undriven"), drivers };
}

// A sensor is referenced to the Uno that supplies it. Do not silently
// bridge isolated boards or choose between conflicting supply rails.
function wiredSensor(state, part) {
  const feeds = wires(state).filter(w => touches(w.to, part.id, "VCC"));
  const [board, rail] = feeds.length === 1 ? feeds[0].from : [];
  const powered = partById(state, board)?.type === "arduino" && ["5V", "3V3"].includes(rail)
    && wires(state).some(w => joins(w, board, "GND", part.id, "GND"));
  return { ...sensorReading(part.type, part.props, powered ? (rail === "5V" ? 5 : 3.3) : 0),
    board: powered ? board : null };
}

export function readInput(state, id, pin, kind = "digital", {floating = false} = {}) {
  const part = partById(state, id);
  if (!part) return 0;
  if (part.type === "button") return pin === "GND" ? 0 : buttonValue(state, part);
  const target = kind === "analog" && typeof pin === "number"
    ? "A" + (pin >= 14 ? pin - 14 : pin) : normalizedControllerPin(part, pin);
  const incoming = wires(state).filter(w => touches(w.to, id, target));
  const wire = incoming.find(w => Object.hasOwn(sensorTypes, partById(state, w.from[0])?.type));
  if (wire) {
    if (incoming.length !== 1 || connectionErrorBase(state, wire.from, wire.to)) return 0;
    const sensor = partById(state, wire.from[0]);
    const reading = wiredSensor(state, sensor);
    if (reading.board !== id || (kind === "analog" && !sensorTypes[sensor.type].analog)) return 0;
    return reading.outputs[wire.from[1]][kind === "analog" ? "adc" : "level"];
  }
  if (kind === "analog") return 0;
  const status = resolveDigitalEndpoint(state, {}, id, target).status;
  if (floating && status === "undriven") return undefined;
  return Number(status === "high");
}

function hasDirectReturn(state, drivers, targetId, targetPin) {
  return drivers.some(({ endpoint: [sourceId] }) =>
    wires(state).some((wire) => joins(wire, sourceId, "GND", targetId, targetPin)));
}

function amplifierEnable(state, amplifier, outputs, gpioWires, warnings) {
  if (![...gpioWires].some(wire => touches(wire.to, amplifier.id, "EN"))) {
    return finite(propsFor(amplifier).enabled, 0) > 0;
  }
  const { status, drivers } = resolveDigitalEndpoint(state, outputs, amplifier.id, "EN", gpioWires);
  if (status === "high") {
    if (hasDirectReturn(state, drivers, amplifier.id, "GND")) return true;
    warnings.push(`Amplifier “${amplifier.id}”: EN is HIGH, but a common ground is missing.`);
  } else {
    const cause = { low: "EN is LOW", undriven: "EN is undriven", conflict: "EN has conflicting drives" }[status];
    warnings.push(`Amplifier “${amplifier.id}” is disabled (${cause}).`);
  }
  return false;
}

function transformRfLevel(part, inputLevel, frequencyHz) {
  const props = propsFor(part);
  if (part.type === "amp") return inputLevel + finite(props.gain) - finite(props.attenuation);
  if (part.type === "rfFilter") {
    const center = Math.max(0, finite(props.centerMHz, catalog.rfFilter.props.centerMHz));
    const halfWidth = Math.max(0, finite(props.passbandMHz, catalog.rfFilter.props.passbandMHz)) / 2;
    const inBand = Math.abs(frequencyHz / 1e6 - center) <= halfWidth;
    const key = inBand ? "insertionLoss" : "rejectionDB";
    return inputLevel - Math.max(0, finite(props[key], catalog.rfFilter.props[key]));
  }
  if (part.type === "splitter") {
    const outputCount = Math.max(1, finite(props.outputs, 2));
    return inputLevel - 10 * Math.log10(outputCount) - finite(props.insertionLoss ?? props.loss);
  }
  if (part.type === "antenna") return inputLevel + finite(props.gain) - finite(props.attenuation);
  return inputLevel;
}

export function rfCableModel(wire) {
  if (wire.lengthM == null && wire.lossPerM == null) return null;
  // Early projects could store only one cable setting.
  const lengthM = Math.max(0, finite(wire.lengthM ?? 1, 1));
  const lossPerM = Math.max(0, finite(wire.lossPerM ?? 0.3, 0.3));
  return { lengthM, lossPerM, lossDb: lengthM * lossPerM };
}

function connectionKey(wire) {
  const endpoints = [JSON.stringify(wire?.from), JSON.stringify(wire?.to)].sort();
  return endpoints.join("|");
}

function roundedLevel(value) {
  return Math.round(value * 1000) / 1000;
}

/**
 * Solve digital enable/ground state and the directed RF chain. `levels` holds
 * TX/output levels and `received` independently holds USRP RX power, both in
 * dBm. `filterInputs` holds filter input power after cable loss. `rfAirPaths`
 * holds link-budget detail only for active, valid free-space paths. A null
 * level means that no active RF signal reaches that endpoint.
 */
export function solve(state, outputs = {}) {
  const levels = {};
  const received = {};
  const filterInputs = {};
  const rfAirPaths = new Map();
  // Wire identity is intentional: an imported second wire may reuse an ID or
  // endpoints but must not inherit the accepted wire’s reading.
  const rfWireSignals = new Map();
  const rfPinLevels = new Map();
  const gpioWires = new Set();
  const active = {};
  const sensors = Object.create(null);
  const warnings = [];
  const allParts = parts(state);
  const validRfWires = [];
  const seenConnections = new Set();

  for (const part of allParts) {
    levels[part.id] = null;
    active[part.id] = ["arduino", "esp32", "fpga"].includes(part.type);
    if (part.type === "usrp") received[part.id] = null;
    if (part.type === "rfFilter") filterInputs[part.id] = null;
  }

  for (const wire of wires(state)) {
    const error = connectionErrorBase(state, wire?.from, wire?.to);
    if (error) {
      warnings.push(`Invalid connection: ${error}`);
      continue;
    }
    const key = connectionKey(wire);
    if (seenConnections.has(key)) {
      warnings.push("Duplicate connection ignored.");
      continue;
    }
    seenConnections.add(key);
    const source = partById(state, wire.from[0]);
    const domain = pinInfo(source.type, wire.from[1]).domain;
    if (domain === "gpio") {
      const target = partById(state, wire.to[0]);
      if (["arduino","esp32"].includes(source.type) && ["arduino","esp32"].includes(target.type)) {
        warnings.push(`Controller-to-controller sketch input propagation is unsupported (${source.id} to ${target.id}).`);
      }
      gpioWires.add(wire);
    }
    if (domain === "rf") {
      if (validRfWires.some((candidate) => touches(candidate.to, wire.to[0], wire.to[1]))) {
        warnings.push(`RF input “${wire.to[0]}.${wire.to[1]}” has multiple sources; the additional connection was ignored.`);
        continue;
      }
      if (wouldCreateRfCycle(state, wire.from, wire.to, validRfWires)) {
        warnings.push("RF signal cycle detected; the connection that closes it was ignored.");
        continue;
      }
      validRfWires.push(wire);
    }
  }

  const enabledAmplifiers = new Set();
  for (const part of allParts) {
    if (part.type === "usrp") {
      levels[part.id] = roundedLevel(finite(propsFor(part).txPower));
      if (Number.isFinite(levels[part.id])) rfPinLevels.set(endpointKey([part.id, "TX"]), levels[part.id]);
      active[part.id] = true;
    } else if (part.type === "amp" && amplifierEnable(state, part, outputs, gpioWires, warnings)) {
      enabledAmplifiers.add(part.id);
    } else if (Object.hasOwn(sensorTypes, part.type)) {
      const reading = sensors[part.id] = wiredSensor(state, part);
      if (!reading.powered) warnings.push(`${part.id} needs VCC and GND from the same Uno.`);
      active[part.id] = reading.powered && (sensorTypes[part.type].analog || !!reading.outputs.OUT.level);
      for (const wire of gpioWires) {
        if (wire.from[0] !== part.id) continue;
        if (reading.powered && reading.board !== wire.to[0]) warnings.push(`${part.id} must feed its own supply board.`);
        if ([...gpioWires].some(w => w !== wire && touches(w.to, ...wire.to))) {
          warnings.push(`${wire.to.join(".")} has multiple input sources.`);
        }
      }
    } else if (part.type === "button") {
      active[part.id] = buttonValue(state, part) > 0;
    }
  }

  // Start only at real TX ports. Each queued signal keeps its own visited-part
  // set, so a feedback wire cannot invent energy. Reaching a USRP RX never
  // changes that USRP's independent TX level.
  const queue = allParts
    .filter((part) => part.type === "usrp")
    .map((part) => {
      const { frequencyHz: rawFrequencyHz, txPower } = propsFor(part);
      return {
        id: part.id, pin: "TX", level: levels[part.id], rawFrequencyHz,
        frequencyHz: Math.max(0, finite(rawFrequencyHz, catalog.usrp.props.frequencyHz)),
        validTxPower: Number.isFinite(txPower),
        visited: new Set([part.id]),
      };
    });

  while (queue.length) {
    const signal = queue.shift();
    for (const wire of validRfWires.filter((candidate) => touches(candidate.from, signal.id, signal.pin))) {
      const target = partById(state, wire.to[0]);
      // A path may terminate at the RX of the same USRP that originated it;
      // RX has no outgoing transition and therefore cannot close a cycle.
      if (!target || (signal.visited.has(target.id) && target.type !== "usrp")) continue;
      const lossDb = rfCableModel(wire)?.lossDb ?? 0;
      const inputLevel = signal.level - lossDb;
      if (!Number.isFinite(inputLevel) || !Number.isFinite(signal.level)) continue;
      rfWireSignals.set(wire, { launchDbm: signal.level, lossDb });
      rfPinLevels.set(endpointKey(wire.to), inputLevel);
      // A disabled amplifier can still receive energy at IN, but cannot drive OUT.
      if (target.type === "amp" && !enabledAmplifiers.has(target.id)) continue;
      if (target.type === "rfFilter") filterInputs[target.id] = roundedLevel(inputLevel);
      let nextLevel;
      if (target.type === "rfAirPath") {
        // Keep legacy wired readouts, but never turn their fallback into a
        // valid free-space budget when the original TX power was malformed.
        if (!signal.validTxPower) {
          warnings.push(`Free-space RF Link “${target.id}”: the upstream transmit power must be a finite number in dBm.`);
          continue;
        }
        const path = calculateAirPath(propsFor(target), signal.rawFrequencyHz, inputLevel);
        if (path.error) {
          warnings.push(`Free-space RF Link “${target.id}”: ${path.error}`);
          continue;
        }
        nextLevel = roundedLevel(path.outputDbm);
        if (!Number.isFinite(nextLevel)) {
          warnings.push(`Free-space RF Link “${target.id}”: the output power is outside the numeric range.`);
          continue;
        }
        rfAirPaths.set(target.id, path);
      } else {
        nextLevel = roundedLevel(transformRfLevel(target, inputLevel, signal.frequencyHz));
      }
      if (target.type === "usrp") {
        if (received[target.id] == null || nextLevel > received[target.id]) received[target.id] = nextLevel;
      } else if (levels[target.id] == null || nextLevel > levels[target.id]) {
        levels[target.id] = nextLevel;
      }
      active[target.id] = true;

      const visited = new Set(signal.visited);
      visited.add(target.id);
      if (isTwoPortRf(target.type)) {
        if (Number.isFinite(nextLevel)) rfPinLevels.set(endpointKey([target.id, "OUT"]), nextLevel);
        queue.push({ ...signal, id: target.id, pin: "OUT", level: nextLevel, visited });
      } else if (target.type === "splitter") {
        for (const pin of catalog.splitter.pins.filter((candidate) => /^OUT\d+$/.test(candidate))) {
          if (Number.isFinite(nextLevel)) rfPinLevels.set(endpointKey([target.id, pin]), nextLevel);
          queue.push({ ...signal, id: target.id, pin, level: nextLevel, visited: new Set(visited) });
        }
      }
    }
  }

  // An LED lights only for unambiguous HIGH with a direct return to a source.
  for (const buzzer of allParts.filter(part => part.type === "buzzer")) {
    const { status, drivers } = resolveDigitalEndpoint(state, outputs, buzzer.id, "IN", gpioWires);
    active[buzzer.id] = status === "high" && hasDirectReturn(state, drivers, buzzer.id, "GND");
    if (status === "conflict") warnings.push(`Buzzer “${buzzer.id}” has conflicting drives.`);
  }

  for (const led of allParts.filter((part) => part.type === "led")) {
    const { status, drivers } = resolveDigitalEndpoint(state, outputs, led.id, "A", gpioWires);
    if (status === "conflict") {
      warnings.push(`LED “${led.id}”: anode has conflicting drives.`);
    } else if (status === "high" && hasDirectReturn(state, drivers, led.id, "K")) {
      active[led.id] = true;
    }
  }

  return { levels, received, filterInputs, sensors, rfAirPaths: Object.fromEntries(rfAirPaths), rfWireSignals, rfPinLevels, gpioWires, active, warnings: [...new Set(warnings)] };
}
