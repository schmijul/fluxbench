export const PROFILE_ID = "uno-r3-b200mini-gpio-v1";

export const GPIO_PROFILE = Object.freeze({
  id: PROFILE_ID,
  version: 1,
  b200: Object.freeze({
    bank: "FP0",
    voltage: 3.3,
    requestBit: 0,
    acknowledgeBit: 1,
    validMask: 0x00ff,
  }),
  uno: Object.freeze({
    voltage: 5,
    clockHz: 16_000_000,
    requestPin: "D2",
    acknowledgePin: "D7",
  }),
  levelShifter: "bidirectional-3v3-5v",
});

const DIGITAL_PIN_MAP = Object.freeze({
  D0: ["D", 0], D1: ["D", 1], D2: ["D", 2], D3: ["D", 3],
  D4: ["D", 4], D5: ["D", 5], D6: ["D", 6], D7: ["D", 7],
  D8: ["B", 0], D9: ["B", 1], D10: ["B", 2], D11: ["B", 3],
  D12: ["B", 4], D13: ["B", 5],
});

export function unoPin(pin) {
  const mapped = DIGITAL_PIN_MAP[pin];
  if (!mapped) throw new Error(`Unsupported Arduino Uno SIL pin: ${pin}.`);
  return { port: mapped[0], bit: mapped[1] };
}

function endpointKey(endpoint) {
  return Array.isArray(endpoint) && endpoint.length === 2 ? `${endpoint[0]}\u0000${endpoint[1]}` : null;
}

function assertHandshakeWire(wires, left, right, label) {
  const a = endpointKey(left);
  const b = endpointKey(right);
  const touching = wires.map((wire) => [endpointKey(wire?.from), endpointKey(wire?.to)])
    .filter(([from, to]) => from === a || from === b || to === a || to === b);
  if (!touching.some(([from, to]) => (from === a && to === b) || (from === b && to === a))) {
    throw Object.assign(new Error(`Canonical project wiring is missing ${label}.`), { code: "INVALID_WIRING" });
  }
  if (touching.length !== 1) {
    throw Object.assign(new Error(`Disconnect extra wires from the ${label} pins before running SIL.`), { code: "INVALID_WIRING" });
  }
}

function connected(wires, endpoints) {
  const adjacency = new Map();
  const add = (a, b) => {
    if (!adjacency.has(a)) adjacency.set(a, []);
    adjacency.get(a).push(b);
  };
  for (const wire of wires) {
    const from = endpointKey(wire?.from);
    const to = endpointKey(wire?.to);
    if (!from || !to) continue;
    add(from, to);
    add(to, from);
  }
  const targets = endpoints.map(endpointKey);
  const seen = new Set([targets[0]]);
  const pending = [targets[0]];
  while (pending.length) {
    for (const next of adjacency.get(pending.pop()) ?? []) {
      if (!seen.has(next)) { seen.add(next); pending.push(next); }
    }
  }
  return targets.every((target) => seen.has(target));
}

export function validateProjectGraph(project, config) {
  if (config?.profile !== PROFILE_ID) {
    throw new Error(`Unsupported SIL profile; expected ${PROFILE_ID}.`);
  }
  const parts = Array.isArray(project?.parts) ? project.parts : [];
  const wires = Array.isArray(project?.wires) ? project.wires : [];
  const ids = {
    uno: config.firmware?.projectPart,
    usrp: config.device?.projectPart,
    shift: config.levelShifter?.projectPart,
  };
  const expectedTypes = { uno: "arduino", usrp: "usrp", shift: "levelShifter" };
  for (const [role, id] of Object.entries(ids)) {
    const part = parts.find((candidate) => candidate?.id === id);
    if (!part || part.type !== expectedTypes[role]) {
      throw new Error(`SIL ${role} projectPart must identify a ${expectedTypes[role]} component.`);
    }
  }
  const uno = parts.find((candidate) => candidate?.id === ids.uno);
  const shifter = parts.find((candidate) => candidate?.id === ids.shift);
  if (uno.props?.voltage !== GPIO_PROFILE.uno.voltage || uno.props?.clockMHz !== GPIO_PROFILE.uno.clockHz / 1_000_000) {
    throw Object.assign(new Error("The SIL Uno must be configured for 5 V and a 16 MHz clock."), { code: "INVALID_WIRING" });
  }
  if (shifter.props?.lowVoltage !== GPIO_PROFILE.b200.voltage || shifter.props?.highVoltage !== GPIO_PROFILE.uno.voltage) {
    throw Object.assign(new Error("The SIL level shifter must translate 3.3 V on LV to 5 V on HV."), { code: "INVALID_WIRING" });
  }
  const required = [
    [[ids.usrp, "FP0.0"], [ids.shift, "LV1"], "request FP0.0 to shifter LV1"],
    [[ids.shift, "HV1"], [ids.uno, "D2"], "request shifter HV1 to Uno D2"],
    [[ids.uno, "D7"], [ids.shift, "HV2"], "acknowledgment Uno D7 to shifter HV2"],
    [[ids.shift, "LV2"], [ids.usrp, "FP0.1"], "acknowledgment shifter LV2 to FP0.1"],
  ];
  for (const [from, to, label] of required) assertHandshakeWire(wires, from, to, label);
  const groundWires = wires.filter((wire) => wire?.from?.[1] === "GND" && wire?.to?.[1] === "GND");
  if (!connected(groundWires, [[ids.uno, "GND"], [ids.usrp, "GND"], [ids.shift, "GND"]])) {
    throw Object.assign(new Error("Canonical project wiring must connect Uno, B200mini and level-shifter ground."), { code: "INVALID_WIRING" });
  }
  return ids;
}

export function validateMask(mask) {
  if (!Number.isInteger(mask) || mask < 0 || mask > GPIO_PROFILE.b200.validMask) {
    const hex = GPIO_PROFILE.b200.validMask.toString(16);
    throw Object.assign(new Error(`GPIO mask must contain only FP0 bits 0..7 (valid mask 0x${hex}).`), {
      code: "INVALID_MASK",
    });
  }
}
