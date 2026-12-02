import { catalog, readInput } from "../data.js";

function allParts(state) {
  return Array.isArray(state?.parts) ? state.parts : [];
}

function allWires(state) {
  return Array.isArray(state?.wires) ? state.wires : [];
}

function endpointTouches(endpoint, id, pin) {
  return Array.isArray(endpoint) && endpoint[0] === id && (pin == null || endpoint[1] === pin);
}

function joins(wire, aId, aPin, bId, bPin) {
  return (endpointTouches(wire?.from, aId, aPin) && endpointTouches(wire?.to, bId, bPin))
    || (endpointTouches(wire?.to, aId, aPin) && endpointTouches(wire?.from, bId, bPin));
}

function boardMask(fpga, id) {
  const raw = fpga?.props?.gpioMask ?? fpga?.gpioMask ?? catalog.fpga.props.gpioMask;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 0 || value > 0xff) {
    fail(id, "gpioMask must be an integer from 0 to 255.");
  }
  return value;
}

function describe(endpoint) {
  return Array.isArray(endpoint) ? `${String(endpoint[0])}.${String(endpoint[1])}` : "incomplete endpoint";
}

function fail(id, message) {
  throw new Error(`FPGA “${id}”: ${message}`);
}

function checkedEndpoint(partsById, endpoint, id) {
  if (!Array.isArray(endpoint) || endpoint.length < 2) fail(id, "a relevant wire has an incomplete endpoint.");
  const part = partsById.get(endpoint[0]);
  if (!part) fail(id, `wire endpoint “${describe(endpoint)}” references a missing component.`);
  if (!catalog[part.type]?.pins.includes(endpoint[1])) {
    fail(id, `wire endpoint “${describe(endpoint)}” references an unknown pin.`);
  }
  return part;
}

function driversTo(wires, targetId, targetPin) {
  return wires.filter((wire) => endpointTouches(wire?.to, targetId, targetPin));
}

/**
 * Read the selected FPGA's functional connections from the workbench graph.
 * Only wires touching this FPGA are interpreted; malformed relevant wiring is
 * rejected instead of being silently omitted from a simulation request.
 */
export function fpgaWiring(state, id) {
  const parts = allParts(state);
  const wires = allWires(state);
  const partsById = new Map(parts.filter((part) => part?.id != null).map((part) => [part.id, part]));
  const fpga = partsById.get(id);
  if (!fpga) fail(id, "component was not found.");
  if (fpga.type !== "fpga") fail(id, `component is “${fpga.type}”, not an FPGA.`);

  const relevant = wires.filter((wire) => endpointTouches(wire?.from, id) || endpointTouches(wire?.to, id));
  const incomingSources = [];
  const monitors = [];
  const gpioInputs = new Map();
  const gpioOutputs = [];

  for (const wire of relevant) {
    const source = checkedEndpoint(partsById, wire?.from, id);
    const target = checkedEndpoint(partsById, wire?.to, id);
    const [fromId, fromPin] = wire.from;
    const [toId, toPin] = wire.to;

    if (fromId === id && toId === id) fail(id, "pins on the same FPGA cannot be connected together.");

    if (joins(wire, id, "GND", target.id, target.type === "led" ? "K" : "GND")
        || joins(wire, id, "GND", source.id, source.type === "led" ? "K" : "GND")) {
      const peer = source.id === id ? target : source;
      const peerPin = source.id === id ? toPin : fromPin;
      const validPeerGround = (peer.type === "button" && peerPin === "GND")
        || (peer.type === "led" && peerPin === "K");
      if (!validPeerGround) fail(id, `unsupported ground connection to “${describe(source.id === id ? wire.to : wire.from)}”.`);
      continue;
    }

    if (source.type === "iqSource" && fromPin === "IQ_OUT" && toId === id && toPin === "IQ_IN") {
      incomingSources.push(source.id);
      continue;
    }
    if (fromId === id && fromPin === "IQ_OUT" && target.type === "iqMonitor" && toPin === "IQ_IN") {
      if (driversTo(wires, target.id, "IQ_IN").length > 1) {
        fail(id, `signal monitor “${target.id}” has multiple I/Q drivers.`);
      }
      monitors.push(target.id);
      continue;
    }

    const gpioInput = /^GPIO_IN([0-7])$/.exec(toId === id ? toPin : "");
    if (source.type === "button" && fromPin === "OUT" && gpioInput) {
      const index = Number(gpioInput[1]);
      if (gpioInputs.has(index)) fail(id, `GPIO_IN${index} has multiple drivers.`);
      gpioInputs.set(index, source);
      continue;
    }

    const gpioOutput = /^GPIO_OUT([0-7])$/.exec(fromId === id ? fromPin : "");
    if (gpioOutput && target.type === "led" && toPin === "A") {
      if (driversTo(wires, target.id, "A").length > 1) fail(id, `LED “${target.id}” has multiple drivers.`);
      gpioOutputs.push({ index: Number(gpioOutput[1]), target });
      continue;
    }

    fail(id, `unsupported connection “${describe(wire.from)}” → “${describe(wire.to)}”.`);
  }

  if (incomingSources.length > 1) fail(id, "IQ_IN has multiple drivers.");

  let gpioMask = boardMask(fpga, id);
  for (const [index, button] of gpioInputs) {
    if (!wires.some((wire) => joins(wire, id, "GND", button.id, "GND"))) {
      fail(id, `button “${button.id}” on GPIO_IN${index} is missing the shared ground connection.`);
    }
    if (readInput(state, button.id, "OUT") > 0) gpioMask |= 1 << index;
    else gpioMask &= ~(1 << index);
  }
  for (const { index, target } of gpioOutputs) {
    if (!wires.some((wire) => joins(wire, id, "GND", target.id, "K"))) {
      fail(id, `LED “${target.id}” on GPIO_OUT${index} is missing the shared ground connection.`);
    }
  }

  return {
    sourceId: incomingSources[0] ?? null,
    monitorIds: [...new Set(monitors)],
    gpioMask,
  };
}
