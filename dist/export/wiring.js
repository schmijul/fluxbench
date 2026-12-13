/*
 * Deterministic, DOM-free engineering wiring exports.
 *
 * Characterized header mappings are based on the Arduino Uno R3 full pinout
 * and the Ettus B2x0 manual's B200mini J6 table. Generic virtual modules do
 * not identify a manufacturer or PCB revision, so their connector names are
 * intentionally reported as uncharacterized.
 */

const TYPE_INFO = Object.freeze({
  arduino: { prefix: "A", name: "Arduino Uno R3", logicV: 5 },
  esp32: { prefix: "MCU", name: "ESP32 development board", logicV: 3.3 },
  usrp: { prefix: "SDR", name: "USRP B200mini", logicV: 3.3 },
  b200mini: { prefix: "SDR", name: "USRP B200mini", logicV: 3.3 },
  "usrp-b200mini": { prefix: "SDR", name: "USRP B200mini", logicV: 3.3 },
  amp: { prefix: "AMP", name: "RF amplifier" },
  rffilter: { prefix: "BPF", name: "RF bandpass filter" },
  rfairpath: { prefix: "AIR", name: "Free-space RF link" },
  splitter: { prefix: "SPL", name: "RF splitter" },
  antenna: { prefix: "ANT", name: "RF antenna" },
  led: { prefix: "D", name: "LED module" },
  button: { prefix: "SW", name: "Push-button module" },
  levelshifter: { prefix: "LS", name: "5 V / 3.3 V level shifter" },
  fpga: { prefix: "FPGA", name: "FPGA development board" },
  iqsource: { prefix: "IQS", name: "I/Q source" },
  iqmonitor: { prefix: "IQM", name: "I/Q signal monitor" },
});

const UNO_DIGITAL_LOW = Object.freeze({
  D0: 1, D1: 2, D2: 3, D3: 4, D4: 5, D5: 6, D6: 7, D7: 8,
});
const UNO_DIGITAL_HIGH = Object.freeze({
  D8: 1, D9: 2, D10: 3, D11: 4, D12: 5, D13: 6, GND: 7, AREF: 8,
});
const UNO_POWER = Object.freeze({
  IOREF: 2, RESET: 3, "3V3": 4, "5V": 5, GND: 6, VIN: 8,
});
const B200MINI_GPIO = Object.freeze({
  GPIO0: 2, GPIO1: 3, GPIO2: 4, GPIO3: 5,
  GPIO4: 8, GPIO5: 9, GPIO6: 10, GPIO7: 11,
});

const asArray = (value) => Array.isArray(value) ? value : [];
const text = (value, fallback = "") => value == null ? fallback : String(value);
const finite = (value) => typeof value === "number" && Number.isFinite(value) ? value : null;
const collator = new Intl.Collator("en", { numeric: true, sensitivity: "base" });
function natural(a, b) {
  const left = String(a);
  const right = String(b);
  return collator.compare(left, right) || (left < right ? -1 : Number(left > right));
}

function xml(value) {
  return text(value).replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\uD800-\uDFFF\uFFFE\uFFFF]/gu, "\uFFFD").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;",
  })[character]);
}

function csv(value) {
  let cell = text(value);
  // Prevent a project-supplied label becoming a spreadsheet formula.
  if (typeof value !== "number" && /^(?:[\s\uFEFF]*[=+\-@＝＋－＠]|[\t\r\n])/.test(cell)) cell = `'${cell}`;
  return /[",\r\n]/.test(cell) ? `"${cell.replace(/"/g, '""')}"` : cell;
}

function canonicalType(type) {
  const normalized = text(type).toLowerCase();
  if (["b200mini", "usrp-b200mini", "usrp_b200mini"].includes(normalized)) return "usrp";
  if (["uno", "uno-r3", "arduino-uno"].includes(normalized)) return "arduino";
  return normalized;
}

function infoFor(part) {
  const key = canonicalType(part?.type);
  return (Object.hasOwn(TYPE_INFO, key) && TYPE_INFO[key]) || {
    prefix: "X",
    name: text(part?.type, "Unknown component"),
  };
}

function referenceMap(parts) {
  const counters = new Map();
  const result = new Map();
  const sorted = [...parts].sort((a, b) => {
    const prefixOrder = natural(infoFor(a).prefix, infoFor(b).prefix);
    return prefixOrder || natural(a?.id, b?.id) || natural(a?.type, b?.type);
  });
  for (const part of sorted) {
    const prefix = infoFor(part).prefix;
    const number = (counters.get(prefix) || 0) + 1;
    counters.set(prefix, number);
    result.set(text(part?.id), `${prefix}${number}`);
  }
  return result;
}

function unoPin(pin) {
  // Uno exposes several electrically common grounds. Use POWER pin 6 as the
  // deterministic export location rather than allowing the DIGITAL header's
  // second GND position to win by object lookup order.
  if (pin === "GND") {
    return characterized("POWER", UNO_POWER.GND, pin, "Ground; other Uno GND header positions are electrically common");
  }
  if (pin in UNO_DIGITAL_LOW) {
    return characterized("DIGITAL 0–7", UNO_DIGITAL_LOW[pin], pin, "5 V logic");
  }
  if (pin in UNO_DIGITAL_HIGH) {
    return characterized("DIGITAL 8–13", UNO_DIGITAL_HIGH[pin], pin, pin === "GND" ? "Ground" : "5 V logic");
  }
  if (/^A[0-5]$/.test(pin)) {
    return characterized("ANALOG IN", Number(pin.slice(1)) + 1, pin, "5 V logic / analog input");
  }
  if (pin in UNO_POWER) {
    return characterized("POWER", UNO_POWER[pin], pin, "Power/control");
  }
  return unknownPin(pin, "This logical pin is not in the characterized Uno R3 shield-header map.");
}

function b200miniPin(pin) {
  const normalized = pin.replace(/^GPIO_/, "GPIO").replace(/^FP0\.(\d)$/, "GPIO$1");
  if (normalized in B200MINI_GPIO) {
    return characterized("J6", B200MINI_GPIO[normalized], normalized, "3.3 V FPGA GPIO; not 5 V tolerant");
  }
  if (normalized === "3V3") return characterized("J6", 1, "3V3", "3.3 V supply; J6 pin 7 is the second 3.3 V pin");
  if (normalized === "GND") return characterized("J6", 6, "GND", "Ground; J6 pin 12 is the second ground pin");
  if (["TX", "TX/RX", "TRX"].includes(normalized)) return characterized("J1 (TRX SMA)", "center", "TX/RX", "RF transmit/receive port");
  if (["RX", "RX2"].includes(normalized)) return characterized("J2 (RX2 SMA)", "center", "RX2", "RF receive-only port");
  return unknownPin(pin, "This logical pin is not in the characterized B200mini J6/J1/J2 map.");
}

function genericPin(part, pin) {
  const type = canonicalType(part?.type);
  const domain = pinDomain(part, pin);
  if (type === "rfairpath") {
    return unknownPin(pin, "Virtual free-space link port; not a physical connector specification.");
  }
  if (["fpga", "iqsource", "iqmonitor"].includes(type)) {
    return {
      connector: domain === "iq" ? "Virtual I/Q stream" : "Logical FPGA port",
      physicalPin: "uncharacterized",
      logicalPin: pin,
      characterized: false,
      note: "The virtual component defines a logical port. Physical pin numbering requires a board profile.",
    };
  }
  const connectors = {
    amp: { IN: "RF IN", OUT: "RF OUT", EN: "EN", GND: "GND", VCC: "VCC" },
    rffilter: { IN: "RF IN", OUT: "RF OUT" },
    splitter: { IN: "RF IN", OUT1: "RF OUT 1", OUT2: "RF OUT 2" },
    antenna: { IN: "RF IN" },
    led: { A: "A / signal", K: "K / ground", GND: "GND" },
    button: { OUT: "OUT / signal", VCC: "VCC", GND: "GND" },
    levelshifter: { LV1: "LV1", HV1: "HV1", LV2: "LV2", HV2: "HV2", GND: "GND" },
  };
  const label = connectors[type]?.[pin];
  if (label) {
    const levelShifter = type === "levelshifter";
    return {
      connector: levelShifter ? `level-shifter header marking “${label}”` : `board marking “${label}”`,
      physicalPin: levelShifter ? label : "uncharacterized",
      logicalPin: pin,
      characterized: false,
      note: levelShifter
        ? "The logical low/high-side marking is known, but its physical header order is module/revision-dependent; verify the selected level-shifter datasheet."
        : "Virtual component has no manufacturer/revision-specific connector pin number; verify the selected hardware datasheet.",
    };
  }
  if (type === "esp32" && /^(GPIO\d+|3V3|VIN|GND)$/.test(pin)) {
    return {
      connector: `header marking “${pin}”`,
      physicalPin: "variant-dependent",
      logicalPin: pin,
      characterized: false,
      note: "ESP32 development-board header positions vary by board revision; match the printed board label and vendor pinout.",
    };
  }
  return unknownPin(pin, "No physical connector mapping is available for this component type and pin.");
}

function characterized(connector, physicalPin, logicalPin, note) {
  return { connector, physicalPin: String(physicalPin), logicalPin, characterized: true, note };
}

function unknownPin(pin, note) {
  return {
    connector: "UNCHARACTERIZED",
    physicalPin: "uncharacterized",
    logicalPin: pin,
    characterized: false,
    note,
  };
}

function physicalPin(part, pin) {
  const logical = text(pin, "?");
  const type = canonicalType(part?.type);
  if (type === "arduino") return unoPin(logical);
  if (type === "usrp") return b200miniPin(logical);
  return genericPin(part, logical);
}

function pinDomain(part, pin) {
  const type = canonicalType(part?.type);
  const normalized = text(pin).toUpperCase();
  if (normalized === "GND" || normalized === "K") return "ground";
  if ((type === "fpga" && /^IQ_(?:IN|OUT)$/.test(normalized))
      || (type === "iqsource" && normalized === "IQ_OUT")
      || (type === "iqmonitor" && normalized === "IQ_IN")) return "iq";
  if (type === "fpga" && /^GPIO_(?:IN|OUT)[0-7]$/.test(normalized)) return "gpio";
  if (["3V3", "5V", "VIN", "VCC"].includes(normalized)) return "power";
  if (["TX", "RX", "RX2", "TX/RX", "TRX", "IN", "OUT", "OUT1", "OUT2"].includes(normalized)
      && ["usrp", "amp", "rffilter", "rfairpath", "splitter", "antenna"].includes(type)) return "rf";
  if (/^(D\d+|A\d+|GPIO_?\d+|FP0\.\d+|EN|OUT|A|LV[12]|HV[12])$/.test(normalized)) return "gpio";
  return "unknown";
}

function pinDirection(part, pin) {
  const type = canonicalType(part?.type);
  const normalized = text(pin).toUpperCase();
  if (pinDomain(part, pin) === "ground") return "ground";
  if (pinDomain(part, pin) === "iq" || (type === "fpga" && /^GPIO_(?:IN|OUT)[0-7]$/.test(normalized))) {
    return normalized.includes("_OUT") ? "out" : "in";
  }
  if (["TX", "TX/RX", "TRX", "OUT", "OUT1", "OUT2"].includes(normalized)) return "out";
  if (["RX", "RX2", "IN", "EN", "A"].includes(normalized)) return "in";
  if (type === "button" && normalized === "OUT") return "out";
  if (["arduino", "esp32", "usrp"].includes(type) && /^(D\d+|A\d+|GPIO_?\d+|FP0\.\d+)$/.test(normalized)) return "io";
  if (type === "levelshifter" && /^(?:LV|HV)[12]$/.test(normalized)) return "io";
  if (["3V3", "5V", "VCC"].includes(normalized)) return "power out";
  return "passive/unknown";
}

function logicVoltage(part, pin) {
  if (pinDomain(part, pin) !== "gpio") return null;
  const type = canonicalType(part?.type);
  const normalized = text(pin).toUpperCase();
  if (type === "levelshifter" && /^LV[12]$/.test(normalized)) return finite(part?.props?.lowVoltage) ?? 3.3;
  if (type === "levelshifter" && /^HV[12]$/.test(normalized)) return finite(part?.props?.highVoltage) ?? 5;
  const explicit = finite(part?.props?.logicVoltage ?? part?.props?.voltage);
  if (explicit != null) return explicit;
  return infoFor(part).logicV ?? null;
}

function levelShift(fromPart, fromPin, toPart, toPin) {
  if (pinDomain(fromPart, fromPin) !== "gpio" || pinDomain(toPart, toPin) !== "gpio") return "not applicable";
  const a = logicVoltage(fromPart, fromPin);
  const b = logicVoltage(toPart, toPin);
  if (a == null || b == null) return "UNCHARACTERIZED — verify both logic levels and thresholds";
  if (Math.abs(a - b) < 0.05) {
    const fromShifter = canonicalType(fromPart?.type) === "levelshifter";
    const toShifter = canonicalType(toPart?.type) === "levelshifter";
    const shifterPin = fromShifter ? text(fromPin).toUpperCase() : toShifter ? text(toPin).toUpperCase() : "";
    if (/^(?:LV|HV)[12]$/.test(shifterPin)) {
      const channel = shifterPin.slice(2);
      const side = shifterPin.startsWith("LV") ? "low" : "high";
      return `level shifting provided by channel ${channel}; this cable is the ${formatNumber(a)} V ${side} side`;
    }
    return `none (${formatNumber(a)} V logic on both ends)`;
  }
  const direction = pinDirection(fromPart, fromPin) === "in" && pinDirection(toPart, toPin) !== "in"
    ? `${formatNumber(b)} V → ${formatNumber(a)} V`
    : `${formatNumber(a)} V → ${formatNumber(b)} V`;
  return `REQUIRED — ${direction} level shifter; share ground and verify direction`;
}

function formatNumber(value) {
  const number = finite(value);
  if (number == null) return "";
  return Number.isInteger(number) ? String(number) : String(Number(number.toFixed(6)));
}

function endpointKey(endpoint) {
  return `${text(endpoint?.[0])}\u0000${text(endpoint?.[1])}`;
}

function canonicalWireKey(wire) {
  const a = endpointKey(wire?.from);
  const b = endpointKey(wire?.to);
  return `${a < b ? a : b}\u0001${a < b ? b : a}\u0001${text(wire?.id)}`;
}

function netNames(wires, partsById) {
  const parent = new Map();
  const find = (key) => {
    if (!parent.has(key)) parent.set(key, key);
    const root = parent.get(key);
    if (root !== key) parent.set(key, find(root));
    return parent.get(key);
  };
  const union = (a, b) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent.set(ra < rb ? rb : ra, ra < rb ? ra : rb);
  };
  for (const wire of wires) union(endpointKey(wire.from), endpointKey(wire.to));

  const groups = new Map();
  for (const wire of wires) {
    const root = find(endpointKey(wire.from));
    if (!groups.has(root)) groups.set(root, []);
    groups.get(root).push(wire);
  }
  const ordered = [...groups.entries()].sort((a, b) => natural(a[0], b[0]));
  const counters = { iq: 0, rf: 0, gpio: 0, power: 0, unknown: 0, ground: 0 };
  const groundGroups = ordered.filter(([, group]) => group.some(wire =>
    [wire.from, wire.to].some(([id, pin]) => pinDomain(partsById.get(text(id)), pin) === "ground"))).length;
  const names = new Map();
  for (const [, group] of ordered) {
    const pins = group.flatMap((wire) => [wire.from, wire.to]);
    const domains = pins.map(([id, pin]) => pinDomain(partsById.get(text(id)), pin));
    const hasGround = domains.includes("ground");
    let name;
    if (hasGround) {
      name = groundGroups === 1 ? "GND" : `GND-${String(++counters.ground).padStart(3, "0")}`;
    } else {
      const domain = ["iq", "rf", "gpio", "power"].find((kind) => domains.includes(kind)) || "unknown";
      counters[domain] += 1;
      const prefix = { iq: "IQ", rf: "RF", gpio: "GPIO", power: "PWR", unknown: "NET" }[domain];
      name = `${prefix}-${String(counters[domain]).padStart(3, "0")}`;
    }
    for (const wire of group) names.set(wire, text(wire.net ?? wire.name, name));
  }
  return names;
}

function normalize(project) {
  const parts = asArray(project?.parts).map((part) => ({ ...part, id: text(part?.id), type: text(part?.type) }));
  const partsById = new Map(parts.map((part) => [part.id, part]));
  const refs = referenceMap(parts);
  const wires = asArray(project?.wires).map((wire) => ({
    ...wire,
    from: asArray(wire?.from).slice(0, 2),
    to: asArray(wire?.to).slice(0, 2),
  })).sort((a, b) => natural(canonicalWireKey(a), canonicalWireKey(b)));
  const nets = netNames(wires, partsById);

  const endpoints = new Map();
  for (const wire of wires) {
    for (const endpoint of [wire.from, wire.to]) {
      const key = endpointKey(endpoint);
      if (endpoints.has(key)) continue;
      const part = partsById.get(text(endpoint[0]));
      const pin = text(endpoint[1], "?");
      endpoints.set(key, {
        key,
        part,
        partId: text(endpoint[0], "?"),
        ref: part ? refs.get(part.id) : `MISSING(${text(endpoint[0], "?")})`,
        pin,
        physical: part ? physicalPin(part, pin) : unknownPin(pin, "Endpoint references a missing component."),
      });
    }
  }

  const rows = wires.map((wire, index) => {
    const from = endpoints.get(endpointKey(wire.from));
    const to = endpoints.get(endpointKey(wire.to));
    const lengthM = finite(wire.lengthM);
    const lossPerM = finite(wire.lossPerM);
    const totalLoss = lengthM != null && lossPerM != null ? lengthM * lossPerM : null;
    const fromDirection = pinDirection(from.part, from.pin);
    const toDirection = pinDirection(to.part, to.pin);
    const bothConfigurable = fromDirection === "io" && toDirection === "io";
    const source = (fromDirection === "out" && toDirection !== "out") || (fromDirection === "io" && toDirection === "in") || bothConfigurable
      ? "from"
      : (toDirection === "out" && fromDirection !== "out") || (toDirection === "io" && fromDirection === "in")
        ? "to"
        : "";
    const direction = source === "from"
      ? `${from.ref}.${from.pin} → ${to.ref}.${to.pin}`
      : source === "to"
        ? `${to.ref}.${to.pin} → ${from.ref}.${from.pin}`
        : "bidirectional/passive/verify";
    return {
      wire,
      index,
      cableRef: `CBL${String(index + 1).padStart(3, "0")}`,
      wireId: text(wire.id, `wire-${String(index + 1).padStart(3, "0")}`),
      net: nets.get(wire),
      domain: pinDomain(from.part, from.pin) === pinDomain(to.part, to.pin) ? pinDomain(from.part, from.pin) : "mixed/verify",
      from,
      to,
      source,
      direction: bothConfigurable ? `${direction} (project direction)` : direction,
      levelShift: levelShift(from.part, from.pin, to.part, to.pin),
      lengthM,
      lossPerM,
      totalLoss,
      color: text(wire.color),
      notes: text(wire.notes),
    };
  });
  return { parts, partsById, refs, wires, endpoints, rows };
}

function endpointLabel(endpoint) {
  return `${endpoint.ref}.${endpoint.pin} — ${endpoint.physical.connector} pin ${endpoint.physical.physicalPin}`;
}

/**
 * Return a stable cable schedule. Rows are sorted by canonical endpoint pairs,
 * not by the source array order, so equivalent project graphs export equally.
 */
export function wiringCsv(project) {
  const { rows } = normalize(project);
  const headers = [
    "cable_ref", "wire_id", "net", "domain",
    "from_ref", "from_component_id", "from_logical_pin", "from_connector", "from_physical_pin", "from_characterized",
    "to_ref", "to_component_id", "to_logical_pin", "to_connector", "to_physical_pin", "to_characterized",
    "signal_direction", "level_shifting", "length_m", "loss_db_per_m", "total_loss_db", "color", "notes",
  ];
  const body = rows.map((row) => [
    row.cableRef, row.wireId, row.net, row.domain,
    row.from.ref, row.from.partId, row.from.pin, row.from.physical.connector, row.from.physical.physicalPin, row.from.physical.characterized ? "yes" : "no",
    row.to.ref, row.to.partId, row.to.pin, row.to.physical.connector, row.to.physical.physicalPin, row.to.physical.characterized ? "yes" : "no",
    row.direction, row.levelShift, formatNumber(row.lengthM), formatNumber(row.lossPerM), formatNumber(row.totalLoss), row.color,
    [row.notes, row.from.physical.note, row.to.physical.note].filter(Boolean).join(" | "),
  ].map(csv).join(","));
  return `${headers.join(",")}\r\n${body.length ? `${body.join("\r\n")}\r\n` : ""}`;
}

/**
 * Return a standalone SVG wiring drawing. It contains print CSS and a complete
 * cable schedule, so opening it in a browser and choosing Print / Save as PDF
 * creates a useful offline handoff without JavaScript or external assets.
 */
export function wiringSvg(project) {
  const normalized = normalize(project);
  const parts = [...normalized.parts].sort((a, b) => natural(normalized.refs.get(a.id), normalized.refs.get(b.id)));
  const columns = Math.min(3, Math.max(1, parts.length));
  const cardWidth = 345;
  const cardGap = 78;
  const margin = 48;
  const width = Math.max(1320, margin * 2 + columns * (cardWidth + cardGap));
  const pinSets = new Map(parts.map((part) => [part.id, [...normalized.endpoints.values()]
    .filter((endpoint) => endpoint.partId === part.id)
    .sort((a, b) => natural(a.pin, b.pin))]));
  const cardHeight = (part) => 78 + Math.max(1, pinSets.get(part.id).length) * 25;
  const rowByPart = new Map(parts.map((part, index) => [part.id, Math.floor(index / columns)]));
  const lanesByRow = Array(Math.max(1, Math.ceil(parts.length / columns))).fill(0);
  const lanes = normalized.rows.map(({ from, to }) => {
    const lastRow = lanesByRow.length - 1;
    const row = Math.min(rowByPart.get(from.partId) ?? lastRow, rowByPart.get(to.partId) ?? lastRow);
    return { row, lane: lanesByRow[row]++ };
  });
  const positions = new Map();
  const channelY = [];
  let currentY = 132;
  lanesByRow.forEach((laneCount, row) => {
    const cards = parts.slice(row * columns, (row + 1) * columns);
    cards.forEach((part, col) => {
      positions.set(part.id, { x: margin + col * (cardWidth + cardGap), y: currentY, w: cardWidth, h: cardHeight(part) });
    });
    channelY[row] = currentY + Math.max(0, ...cards.map(cardHeight)) + 24;
    currentY = channelY[row] + laneCount * 22 + 15;
  });

  const diagramBottom = Math.max(180, currentY);
  const scheduleColumns = {
    cable: margin + 10,
    net: margin + 92,
    from: margin + 194,
    to: margin + 494,
    interface: margin + 794,
  };
  const scheduleRowHeight = 52;
  const scheduleTop = diagramBottom + 24;
  const scheduleHeight = 74 + Math.max(1, normalized.rows.length) * scheduleRowHeight;
  const height = scheduleTop + scheduleHeight + 80;
  const projectName = text(project?.name, "Untitled Fluxbench project");

  const partMarkup = parts.map((part) => {
    const box = positions.get(part.id);
    const ref = normalized.refs.get(part.id);
    const info = infoFor(part);
    const pins = pinSets.get(part.id);
    const pinRows = (pins.length ? pins : [{ pin: "No connected pins", physical: unknownPin("", "") }]).map((endpoint, index) => {
      const y = box.y + 68 + index * 25;
      const physical = endpoint.physical;
      return `<g class="pin-row${physical.characterized ? "" : " warning"}" data-pin="${xml(endpoint.pin)}">`
        + `<text x="${box.x + 16}" y="${y}">${xml(endpoint.pin)}</text>`
        + `<text class="pin-physical" x="${box.x + 122}" y="${y}">${xml(physical.connector)} · ${xml(physical.physicalPin)}</text>`
        + `</g>`;
    }).join("");
    return `<g class="component" data-component="${xml(part.id)}" data-ref="${xml(ref)}">`
      + `<rect x="${box.x}" y="${box.y}" width="${box.w}" height="${box.h}" rx="10"/>`
      + `<text class="ref" x="${box.x + 16}" y="${box.y + 25}">${xml(ref)}</text>`
      + `<text class="part-name" x="${box.x + 103}" y="${box.y + 25}">${xml(info.name)}</text>`
      + `<text class="part-id" x="${box.x + 16}" y="${box.y + 47}">Project ID: ${xml(part.id)}</text>`
      + pinRows + `</g>`;
  }).join("\n");

  const endpointAnchor = (endpoint) => {
    const box = positions.get(endpoint.partId);
    if (!box) return { x: width - margin - cardGap, y: diagramBottom - 20 };
    const pins = pinSets.get(endpoint.partId);
    const index = Math.max(0, pins.findIndex((candidate) => candidate.key === endpoint.key));
    return { x: box.x + box.w, y: box.y + 64 + index * 25 };
  };
  const wireMarkup = normalized.rows.map((row, index) => {
    const a = endpointAnchor(row.from);
    const b = endpointAnchor(row.to);
    // Keep vertical segments in column gaps, with each cable's label on its own track below a card row.
    const aTrack = a.x + 10 + (index % 4) * 13;
    const bTrack = b.x + 16 + (index % 4) * 13;
    const y = channelY[lanes[index].row] + lanes[index].lane * 22;
    const path = `M${a.x},${a.y} H${aTrack} V${y} H${bTrack} V${b.y} H${b.x}`;
    const direction = row.source === "from" ? ' marker-end="url(#arrow)"'
      : row.source === "to" ? ' marker-start="url(#arrow)"' : "";
    const shortTrack = Math.abs(aTrack - bTrack) < 140;
    let labelX = (aTrack + bTrack) / 2;
    let labelAnchor = "middle";
    if (shortTrack) {
      const rightLabel = Math.max(a.x, b.x) + 65;
      const roomOnRight = width - margin - rightLabel >= 130;
      labelX = roomOnRight ? rightLabel : Math.min(a.x, b.x);
      labelAnchor = roomOnRight ? "start" : "end";
    }
    return `<g class="wire ${xml(row.domain)}" data-wire="${xml(row.wireId)}" data-cable-ref="${row.cableRef}">`
      + `<title>${xml(`${row.cableRef} ${row.net}: ${endpointLabel(row.from)} to ${endpointLabel(row.to)}`)}</title>`
      + `<path d="${path}"${direction}/>`
      + `<text x="${labelX}" y="${y - 5}" text-anchor="${labelAnchor}">${xml(`${row.cableRef} · ${row.net}`)}</text>`
      + `</g>`;
  }).join("\n");

  const scheduleRows = normalized.rows.length ? normalized.rows.map((row, index) => {
    const y = scheduleTop + 70 + index * scheduleRowHeight;
    const properties = row.lengthM == null && row.lossPerM == null
      ? "length/loss not specified"
      : `${formatNumber(row.lengthM) || "?"} m · ${formatNumber(row.lossPerM) || "?"} dB/m · ${formatNumber(row.totalLoss) || "?"} dB total`;
    const warning = row.from.physical.characterized && row.to.physical.characterized ? "" : " warning";
    const [interfaceNote, detail] = row.levelShift.split("; ");
    const endpoint = (pin, x) => `<text x="${x}" y="${y}">${xml(`${pin.ref}.${pin.pin}`)}</text>`
      + `<text class="small" x="${x}" y="${y + 15}">${xml(`${pin.physical.connector} · ${pin.physical.physicalPin}`)}</text>`;
    return `<g class="schedule-row${warning}" data-schedule-wire="${xml(row.wireId)}">`
      + `<rect x="${margin}" y="${y - 19}" width="${width - margin * 2}" height="${scheduleRowHeight}"/>`
      + `<text class="schedule-id" x="${scheduleColumns.cable}" y="${y}">${row.cableRef}</text>`
      + `<text x="${scheduleColumns.net}" y="${y}">${xml(row.net)}</text>`
      + endpoint(row.from, scheduleColumns.from)
      + endpoint(row.to, scheduleColumns.to)
      + `<text x="${scheduleColumns.interface}" y="${y - 5}">${xml(properties)}</text>`
      + `<text class="small" x="${scheduleColumns.interface}" y="${y + 10}">${xml(interfaceNote)}</text>`
      + (detail ? `<text class="small" x="${scheduleColumns.interface}" y="${y + 23}">${xml(detail)}</text>` : "")
      + `</g>`;
  }).join("\n") : `<text x="${margin}" y="${scheduleTop + 74}">No cables are defined in this project.</text>`;
  const scheduleHeadings = [
    [scheduleColumns.cable, "CABLE"],
    [scheduleColumns.net, "NET"],
    [scheduleColumns.from, "FROM · LOGICAL / PHYSICAL"],
    [scheduleColumns.to, "TO · LOGICAL / PHYSICAL"],
    [scheduleColumns.interface, "CABLE / INTERFACE"],
  ].map(([x, label]) => `<text x="${x}" y="${scheduleTop + 31}">${label}</text>`).join("");

  return `<?xml version="1.0" encoding="UTF-8"?>\n`
    + `<svg xmlns="http://www.w3.org/2000/svg" xml:lang="en" role="img" aria-labelledby="title description" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">\n`
    + `<title id="title">${xml(projectName)} wiring schematic</title>`
    + `<desc id="description">Deterministic Fluxbench component wiring and cable schedule. Uncharacterized physical pins are visibly marked.</desc>`
    + `<style>
      @page { size: A3 landscape; margin: 10mm; }
      :root { color-scheme: light; }
      text { font-family: Inter, "Segoe UI", Arial, sans-serif; fill: #20252b; font-size: 12px; }
      .title { font-size: 26px; font-weight: 700; fill: #2f2750; }
      .subtitle { font-size: 12px; fill: #625b73; }
      .component rect { fill: #fbfbfd; stroke: #72619a; stroke-width: 1.5; }
      .ref { font-size: 16px; font-weight: 800; fill: #5e3ca6; }
      .part-name { font-size: 14px; font-weight: 650; }
      .part-id, .small { font-size: 10px; fill: #6b6872; }
      .pin-physical { font-size: 10px; }
      .pin-row text:first-child { font-weight: 700; }
      .warning text { fill: #9a4c19; }
      .wire path { fill: none; stroke: #6d5a91; stroke-width: 2; stroke-linejoin: round; opacity: .82; }
      .wire.rf path { stroke: #7551c5; stroke-width: 3; }
      .wire.iq path { stroke: #007b85; stroke-width: 3; }
      .wire.ground path { stroke: #40454b; }
      .wire.gpio path { stroke: #d17a22; }
      .wire text { paint-order: stroke; stroke: white; stroke-width: 4px; font-size: 10px; font-weight: 700; }
      .schedule-title { font-size: 19px; font-weight: 750; fill: #2f2750; }
      .schedule-head { font-size: 10px; font-weight: 700; fill: #5f5969; }
      .schedule-row rect { fill: #fff; stroke: #dedbe5; }
      .schedule-row.warning rect { fill: #fff8ef; stroke: #e4b88e; }
      .schedule-id { font-weight: 800; fill: #5e3ca6; }
      .footer { font-size: 10px; fill: #696470; }
      @media print {
        svg { width: 100%; height: auto; max-width: 400mm; max-height: 270mm; }
        .wire path { opacity: 1; }
      }
    </style>`
    + `<defs><marker id="arrow" markerWidth="6" markerHeight="6" refX="5" refY="3" orient="auto-start-reverse"><path d="M0,0 L6,3 L0,6 z" fill="#6d5a91"/></marker></defs>`
    + `<text class="title" x="${margin}" y="52">${xml(projectName)} · Wiring schematic</text>`
    + `<text class="subtitle" x="${margin}" y="78">References and cable numbers are assigned deterministically from stable project IDs. Orange rows require datasheet verification.</text>`
    + `<g class="wires">${wireMarkup}</g><g class="components">${partMarkup}</g>`
    + `<text class="schedule-title" x="${margin}" y="${scheduleTop}">Cable schedule</text>`
    + `<g class="schedule-head">${scheduleHeadings}</g>`
    + `<g class="schedule">${scheduleRows}</g>`
    + `<text class="footer" x="${margin}" y="${height - 34}">PRINT / PDF: Open this SVG in a browser, choose Print, select landscape and fit to page, then Save as PDF.</text>`
    + `<text class="footer" x="${width - margin}" y="${height - 34}" text-anchor="end">Generated by Fluxbench · no external assets</text>`
    + `</svg>\n`;
}
